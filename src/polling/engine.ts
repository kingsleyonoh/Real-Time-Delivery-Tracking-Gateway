import { and, asc, eq, isNull, notInArray, sql } from "drizzle-orm";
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
  carrierAttempts?: number;
  carrierErrors?: number;
  lastErrorMessage?: string | null;
};

export type PollingCarrierStatus = {
  carrier: Carrier;
  pollIntervalMs: number;
  running: boolean;
  lastCycleAt: string | null;
  lastCycleStatus: "completed" | "failed" | "skipped" | null;
  lastErrorMessage: string | null;
};

export type PollingEngineStatus = {
  enabled: boolean;
  running: boolean;
  carriers: PollingCarrierStatus[];
  lastCycleAt: string | null;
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
  onCycleComplete?: (summary: PollingCycleSummary) => Promise<void> | void;
  logger?: PollingEngineLogger;
  intervalRunner?: IntervalRunner;
  batchSize?: number;
  sleep?: SleepFn;
  closeTimeoutMs?: number;
};

export type PollingEngine = {
  start: () => Promise<void>;
  stop: () => void;
  close: () => Promise<void>;
  runCarrierCycle: (carrier: Carrier) => Promise<PollCycleResult<PollingCycleSummary>>;
  getStatus: () => PollingEngineStatus;
};

type CarrierLoop = {
  config: CarrierPollingConfig;
  adapter: CarrierAdapter;
  scheduler: PollCycleScheduler;
  intervalHandle: unknown;
  lastCycleAt: string | null;
  lastCycleStatus: "completed" | "failed" | "skipped" | null;
  lastErrorMessage: string | null;
};

type EngineState = "idle" | "starting" | "running" | "stopping" | "closed";

const defaultCloseTimeoutMs = 10_000;
const terminalShipmentStatuses: Array<"delivered" | "returned"> = ["delivered", "returned"];
const defaultIntervalRunner: IntervalRunner = {
  setInterval: (run, intervalMs) => setInterval(run, intervalMs),
  clearInterval: (handle) => {
    clearInterval(handle as ReturnType<typeof setInterval>);
  }
};

export function sanitizePollingErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "Poll cycle failed";
  return raw
    .replace(/(?:https?|postgres(?:ql)?|rediss?|amqps?|nats):\/\/\S+/gi, "[url]")
    .replace(/Bearer\s+\S+/gi, "Bearer [Redacted]")
    .replace(
      /(["']?(?:api[_-]?key|token|secret|password|authorization)["']?\s*[:=]\s*["']?)(?!Bearer \[Redacted\])[^\s"',}]+/gi,
      "$1[Redacted]"
    )
    .slice(0, 200);
}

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

export async function recordCarrierPollStats(
  db: Database,
  summary: PollingCycleSummary,
  recordedAt: Date = new Date()
): Promise<void> {
  const carrierAttempts = summary.carrierAttempts ?? 0;
  const carrierErrors = summary.carrierErrors ?? 0;
  const lastErrorMessage = summary.lastErrorMessage
    ? sanitizePollingErrorMessage(summary.lastErrorMessage)
    : undefined;

  await db
    .update(carrierConfigs)
    .set({
      pollAttempts: sql`${carrierConfigs.pollAttempts} + ${carrierAttempts}`,
      pollErrors: sql`${carrierConfigs.pollErrors} + ${carrierErrors}`,
      lastPolledAt: recordedAt,
      ...(carrierErrors > 0
        ? {
            lastErrorAt: recordedAt,
            ...(lastErrorMessage ? { lastErrorMessage } : {})
          }
        : {}),
      updatedAt: recordedAt
    })
    .where(eq(carrierConfigs.carrier, summary.carrier));
}

export function createDefaultCarrierAdapterFactory(config: AppConfig): CarrierAdapterFactory {
  return (carrierConfig) => {
    if (carrierConfig.carrier === "dhl") {
      if (!config.carriers.dhl.apiKey.trim()) {
        return undefined;
      }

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
  const closeTimeoutMs = options.closeTimeoutMs ?? defaultCloseTimeoutMs;
  if (!Number.isFinite(closeTimeoutMs) || closeTimeoutMs < 0) {
    throw new RangeError("closeTimeoutMs must be a non-negative finite number");
  }

  const loops = new Map<Carrier, CarrierLoop>();
  const activeCycles = new Set<Promise<unknown>>();
  const closeController = new AbortController();
  const closeSignal = closeController.signal;
  let state: EngineState = "idle";
  let closePromise: Promise<void> | undefined;
  let lastCycleAt: string | null = null;

  const isStoppingOrClosed = (): boolean =>
    state === "stopping" || state === "closed" || closeSignal.aborted;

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
      errors: 0,
      carrierAttempts: 0,
      carrierErrors: 0,
      lastErrorMessage: null
    };
    if (isStoppingOrClosed()) {
      return summary;
    }

    const activeShipments = await options.queryActiveShipments(config.carrier);
    summary.shipmentsPolled = activeShipments.length;

    for (const batch of batchActiveShipments(activeShipments, { batchSize: options.batchSize })) {
      if (isStoppingOrClosed()) {
        break;
      }
      await pollBatch(batch, config, adapter, summary);
    }

    if (isStoppingOrClosed()) {
      return summary;
    }

    logger.info(summary, "Polling cycle summary");
    if (options.onCycleComplete) {
      try {
        await options.onCycleComplete(summary);
      } catch (error) {
        logger.error(
          { carrier: config.carrier, error: sanitizePollingErrorMessage(error) },
          "Polling cycle persistence hook failed"
        );
      }
    }
    return summary;
  }

  async function pollBatch(
    batch: ActiveShipmentForPolling[],
    config: CarrierPollingConfig,
    adapter: CarrierAdapter,
    summary: PollingCycleSummary
  ): Promise<void> {
    for (const shipment of batch) {
      if (isStoppingOrClosed()) {
        break;
      }
      try {
        const events = await trackWithRetry(adapter, shipment, config, summary);
        if (isStoppingOrClosed()) {
          break;
        }
        summary.eventsFound += events.length;
        await processEvents(events, shipment, config.carrier, summary);
      } catch (error) {
        if (isStoppingOrClosed()) {
          logger.info(
            { carrier: config.carrier, shipmentId: shipment.id, trackingNumber: shipment.trackingNumber },
            "Carrier tracking aborted during polling engine shutdown"
          );
          break;
        }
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
        if (isStoppingOrClosed()) {
          throw closeSignal.reason instanceof Error
            ? closeSignal.reason
            : new Error("Polling engine stopping");
        }
        summary.carrierAttempts = (summary.carrierAttempts ?? 0) + 1;
        try {
          return await adapter.track(shipment.trackingNumber, { signal: closeSignal });
        } catch (error) {
          if (isStoppingOrClosed()) {
            throw error;
          }
          summary.errors += 1;
          summary.carrierErrors = (summary.carrierErrors ?? 0) + 1;
          summary.lastErrorMessage = sanitizePollingErrorMessage(error);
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
        sleep: options.sleep,
        signal: closeSignal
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
      if (isStoppingOrClosed()) {
        break;
      }
      const input = toProcessorInput(event, shipment, carrier);
      const result = await options.processor.process(input);

      if (result.outcome === "duplicate") {
        summary.eventsDeduplicated += 1;
      }

      if (result.outcome === "failed") {
        summary.errors += 1;
        summary.lastErrorMessage = sanitizePollingErrorMessage(result.error);
        logger.error(
          { carrier, shipmentId: shipment.id, trackingNumber: shipment.trackingNumber, dedupKey: event.dedupKey, error: result.error },
          "Tracking event processing failed during poll cycle"
        );
      }
    }
  }

  function runTrackedCycle(loop: CarrierLoop): Promise<PollCycleResult<PollingCycleSummary>> {
    const promise = loop.scheduler.run(async () => pollCarrier(loop.config, loop.adapter)).then((result) => {
      const timestamp = result.status === "skipped"
        ? result.skippedAt.toISOString()
        : result.finishedAt.toISOString();
      loop.lastCycleAt = timestamp;
      loop.lastCycleStatus = result.status;
      if (result.status === "failed") {
        loop.lastErrorMessage = sanitizePollingErrorMessage(result.error);
      } else if (result.status === "completed") {
        loop.lastErrorMessage = result.value.lastErrorMessage ?? null;
      }
      lastCycleAt = timestamp;
      return result;
    });

    activeCycles.add(promise);
    void promise.finally(() => {
      activeCycles.delete(promise);
    });
    return promise;
  }

  return {
    async start(): Promise<void> {
      if (state === "running" || state === "starting" || isStoppingOrClosed()) {
        return;
      }

      state = "starting";
      try {
        const configs = await options.loadEnabledCarrierConfigs();
        if (isStoppingOrClosed()) {
          return;
        }

        const createdLoops: CarrierLoop[] = [];
        for (const config of configs) {
          const adapter = resolveAdapter(config);
          const scheduler = new PollCycleScheduler({ carrier: config.carrier, logger });
          const loop: CarrierLoop = {
            config,
            adapter,
            scheduler,
            intervalHandle: undefined,
            lastCycleAt: null,
            lastCycleStatus: null,
            lastErrorMessage: null
          };
          createdLoops.push(loop);
        }

        if (isStoppingOrClosed()) {
          return;
        }

        for (const loop of createdLoops) {
          loop.intervalHandle = intervalRunner.setInterval(() => {
            if (!isStoppingOrClosed()) {
              void runTrackedCycle(loop);
            }
          }, loop.config.pollIntervalMs);
          loops.set(loop.config.carrier, loop);
        }

        state = "running";
        logger.info({ carriersStarted: configs.length }, "Polling engine started");
      } catch (error) {
        if (!isStoppingOrClosed()) {
          state = "idle";
        }
        throw error;
      }
    },

    stop(): void {
      if (isStoppingOrClosed() && loops.size === 0) {
        return;
      }

      state = "stopping";
      if (!closeSignal.aborted) {
        closeController.abort(new Error("Polling engine stopping"));
      }

      for (const loop of loops.values()) {
        intervalRunner.clearInterval(loop.intervalHandle);
      }
      loops.clear();
      logger.info({}, "Polling engine stopped");
    },

    async close(): Promise<void> {
      if (closePromise) {
        return closePromise;
      }

      closePromise = (async () => {
        this.stop();

        if (activeCycles.size > 0) {
          const drainPromise = Promise.allSettled([...activeCycles]).then(() => "drained" as const);
          let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
          const timeoutPromise = new Promise<"timed_out">((resolve) => {
            timeoutHandle = setTimeout(() => resolve("timed_out"), closeTimeoutMs);
            timeoutHandle.unref?.();
          });

          try {
            const outcome = await Promise.race([drainPromise, timeoutPromise]);
            if (outcome === "timed_out") {
              logger.warn(
                { activeCycles: activeCycles.size, closeTimeoutMs },
                "Polling engine close timed out before all active cycles drained"
              );
            }
          } finally {
            if (timeoutHandle !== undefined) {
              clearTimeout(timeoutHandle);
            }
          }
        }

        state = "closed";
      })();

      return closePromise;
    },

    async runCarrierCycle(carrier: Carrier): Promise<PollCycleResult<PollingCycleSummary>> {
      const loop = loops.get(carrier);
      if (loop === undefined) {
        throw new Error(`Polling loop is not started for ${carrier}`);
      }

      return await runTrackedCycle(loop);
    },

    getStatus(): PollingEngineStatus {
      const running = state === "running";
      return {
        enabled: true,
        running,
        carriers: [...loops.values()].map((loop) => ({
          carrier: loop.config.carrier,
          pollIntervalMs: loop.config.pollIntervalMs,
          running,
          lastCycleAt: loop.lastCycleAt,
          lastCycleStatus: loop.lastCycleStatus,
          lastErrorMessage: loop.lastErrorMessage
        })),
        lastCycleAt
      };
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
