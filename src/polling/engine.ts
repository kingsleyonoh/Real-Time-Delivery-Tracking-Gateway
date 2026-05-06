import { and, asc, eq, isNull, notInArray } from "drizzle-orm";
import { DhlAdapter } from "@/adapters/dhl.adapter.js";
import { DpdAdapter } from "@/adapters/dpd.adapter.js";
import { GlsAdapter } from "@/adapters/gls.adapter.js";
import type { CarrierAdapter, NormalizedEvent } from "@/adapters/types.js";
import type { AppConfig } from "@/config.js";
import type { Database } from "@/db/client.js";
import { carrierConfigs, shipments, type Carrier } from "@/db/schema.js";
import type { EventProcessor, ProcessTrackingEventInput } from "@/events/processor.js";
import { logger as defaultLogger } from "@/lib/logger.js";
import { batchActiveShipments, type ActiveShipmentForPolling } from "./batches.js";
import { withExponentialBackoff, type SleepFn } from "./retry.js";
import { PollCycleScheduler, type PollCycleResult } from "./scheduler.js";

export type CarrierPollingConfig = {
  carrier: Carrier;
  pollIntervalMs: number;
  maxRetries: number;
  backoffBaseMs: number;
  apiBaseUrl: string;
};

export type PollingCycleSummary = {
  carrier: Carrier;
  shipmentsPolled: number;
  eventsFound: number;
  eventsDeduplicated: number;
  errors: number;
};

export type PollingEngineLogger = {
  info: (object: Record<string, unknown>, message?: string) => void;
  warn: (object: Record<string, unknown>, message?: string) => void;
  error: (object: Record<string, unknown>, message?: string) => void;
};

export type IntervalRunner = {
  setInterval: (run: () => void, intervalMs: number) => unknown;
  clearInterval: (handle: unknown) => void;
};

export type CarrierAdapterRegistry = Partial<Record<Carrier, CarrierAdapter>>;
export type CarrierAdapterFactory = (config: CarrierPollingConfig) => CarrierAdapter | undefined;

export type CreatePollingEngineOptions = {
  loadEnabledCarrierConfigs: () => Promise<CarrierPollingConfig[]>;
  queryActiveShipments: (carrier: Carrier) => Promise<ActiveShipmentForPolling[]>;
  processor: EventProcessor;
  adapters?: CarrierAdapterRegistry;
  adapterFactory?: CarrierAdapterFactory;
  logger?: PollingEngineLogger;
  intervalRunner?: IntervalRunner;
  batchSize?: number;
  sleep?: SleepFn;
};

export type PollingEngine = {
  start: () => Promise<void>;
  stop: () => void;
  close: () => Promise<void>;
  runCarrierCycle: (carrier: Carrier) => Promise<PollCycleResult<PollingCycleSummary>>;
};

type CarrierLoop = {
  config: CarrierPollingConfig;
  adapter: CarrierAdapter;
  scheduler: PollCycleScheduler;
  intervalHandle: unknown;
};

const terminalShipmentStatuses: Array<"delivered" | "returned"> = ["delivered", "returned"];
const defaultIntervalRunner: IntervalRunner = {
  setInterval: (run, intervalMs) => setInterval(run, intervalMs),
  clearInterval: (handle) => {
    clearInterval(handle as ReturnType<typeof setInterval>);
  }
};

export async function loadEnabledCarrierPollingConfigs(
  db: Database
): Promise<CarrierPollingConfig[]> {
  return await db
    .select({
      carrier: carrierConfigs.carrier,
      pollIntervalMs: carrierConfigs.pollIntervalMs,
      maxRetries: carrierConfigs.maxRetries,
      backoffBaseMs: carrierConfigs.backoffBaseMs,
      apiBaseUrl: carrierConfigs.apiBaseUrl
    })
    .from(carrierConfigs)
    .where(eq(carrierConfigs.enabled, true))
    .orderBy(asc(carrierConfigs.carrier));
}

export async function queryActiveShipmentsForCarrier(
  db: Database,
  carrier: Carrier
): Promise<ActiveShipmentForPolling[]> {
  return await db
    .select({
      id: shipments.id,
      trackingNumber: shipments.trackingNumber
    })
    .from(shipments)
    .where(
      and(
        eq(shipments.carrier, carrier),
        notInArray(shipments.currentStatus, terminalShipmentStatuses),
        isNull(shipments.deletedAt)
      )
    )
    .orderBy(asc(shipments.trackingNumber));
}

export function createDefaultCarrierAdapterFactory(config: AppConfig): CarrierAdapterFactory {
  return (carrierConfig) => {
    if (carrierConfig.carrier === "dhl") {
      return new DhlAdapter({
        apiKey: config.carriers.dhl.apiKey,
        apiBaseUrl: carrierConfig.apiBaseUrl
      });
    }

    if (carrierConfig.carrier === "dpd") {
      return new DpdAdapter({ apiBaseUrl: carrierConfig.apiBaseUrl });
    }

    return new GlsAdapter({ apiBaseUrl: carrierConfig.apiBaseUrl });
  };
}

export function createPollingEngine(options: CreatePollingEngineOptions): PollingEngine {
  const logger = options.logger ?? defaultLogger;
  const intervalRunner = options.intervalRunner ?? defaultIntervalRunner;
  const loops = new Map<Carrier, CarrierLoop>();
  let started = false;

  function resolveAdapter(config: CarrierPollingConfig): CarrierAdapter {
    const adapter = options.adapterFactory?.(config) ?? options.adapters?.[config.carrier];
    if (adapter === undefined) {
      throw new Error(`No carrier adapter registered for ${config.carrier}`);
    }
    return adapter;
  }

  async function pollCarrier(config: CarrierPollingConfig, adapter: CarrierAdapter): Promise<PollingCycleSummary> {
    const summary: PollingCycleSummary = {
      carrier: config.carrier,
      shipmentsPolled: 0,
      eventsFound: 0,
      eventsDeduplicated: 0,
      errors: 0
    };
    const activeShipments = await options.queryActiveShipments(config.carrier);
    summary.shipmentsPolled = activeShipments.length;

    for (const batch of batchActiveShipments(activeShipments, { batchSize: options.batchSize })) {
      await pollBatch(batch, config, adapter, summary);
    }

    logger.info(summary, "Polling cycle summary");
    return summary;
  }

  async function pollBatch(
    batch: ActiveShipmentForPolling[],
    config: CarrierPollingConfig,
    adapter: CarrierAdapter,
    summary: PollingCycleSummary
  ): Promise<void> {
    for (const shipment of batch) {
      try {
        const events = await trackWithRetry(adapter, shipment, config, summary);
        summary.eventsFound += events.length;
        await processEvents(events, shipment, config.carrier, summary);
      } catch (error) {
        logger.error(
          { carrier: config.carrier, shipmentId: shipment.id, trackingNumber: shipment.trackingNumber, error },
          "Carrier tracking failed during poll cycle"
        );
      }
    }
  }

  async function trackWithRetry(
    adapter: CarrierAdapter,
    shipment: ActiveShipmentForPolling,
    config: CarrierPollingConfig,
    summary: PollingCycleSummary
  ): Promise<NormalizedEvent[]> {
    return await withExponentialBackoff(
      async () => {
        try {
          return await adapter.track(shipment.trackingNumber);
        } catch (error) {
          summary.errors += 1;
          logger.warn(
            { carrier: config.carrier, trackingNumber: shipment.trackingNumber, error },
            "Carrier tracking attempt failed"
          );
          throw error;
        }
      },
      {
        maxRetries: config.maxRetries,
        baseDelayMs: config.backoffBaseMs,
        sleep: options.sleep
      }
    );
  }

  async function processEvents(
    events: NormalizedEvent[],
    shipment: ActiveShipmentForPolling,
    carrier: Carrier,
    summary: PollingCycleSummary
  ): Promise<void> {
    for (const event of events) {
      const input = toProcessorInput(event, shipment, carrier);
      const result = await options.processor.process(input);

      if (result.outcome === "duplicate") {
        summary.eventsDeduplicated += 1;
      }

      if (result.outcome === "failed") {
        summary.errors += 1;
        logger.error(
          { carrier, shipmentId: shipment.id, trackingNumber: shipment.trackingNumber, dedupKey: event.dedupKey, error: result.error },
          "Tracking event processing failed during poll cycle"
        );
      }
    }
  }

  return {
    async start(): Promise<void> {
      if (started) {
        return;
      }

      const configs = await options.loadEnabledCarrierConfigs();
      for (const config of configs) {
        const adapter = resolveAdapter(config);
        const scheduler = new PollCycleScheduler({ carrier: config.carrier, logger });
        const handle = intervalRunner.setInterval(() => {
          void scheduler.run(async () => pollCarrier(config, adapter));
        }, config.pollIntervalMs);

        loops.set(config.carrier, { config, adapter, scheduler, intervalHandle: handle });
      }

      started = true;
      logger.info({ carriersStarted: configs.length }, "Polling engine started");
    },

    stop(): void {
      for (const loop of loops.values()) {
        intervalRunner.clearInterval(loop.intervalHandle);
      }
      loops.clear();
      started = false;
      logger.info({}, "Polling engine stopped");
    },

    async close(): Promise<void> {
      this.stop();
    },

    async runCarrierCycle(carrier: Carrier): Promise<PollCycleResult<PollingCycleSummary>> {
      const loop = loops.get(carrier);
      if (loop === undefined) {
        throw new Error(`Polling loop is not started for ${carrier}`);
      }

      return await loop.scheduler.run(async () => pollCarrier(loop.config, loop.adapter));
    }
  };
}

function toProcessorInput(
  event: NormalizedEvent,
  shipment: ActiveShipmentForPolling,
  carrier: Carrier
): ProcessTrackingEventInput {
  return {
    shipmentId: shipment.id,
    trackingNumber: shipment.trackingNumber,
    carrier,
    carrierStatus: event.carrierStatus,
    normalizedStatus: event.normalizedStatus,
    location: event.location,
    description: event.description,
    carrierTimestamp: event.carrierTimestamp,
    dedupKey: event.dedupKey
  };
}
