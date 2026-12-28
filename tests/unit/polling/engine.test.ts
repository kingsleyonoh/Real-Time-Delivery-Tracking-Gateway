import { describe, expect, it, vi } from "vitest";
import type { CarrierAdapter, NormalizedEvent } from "@/adapters/types.js";
import type { ProcessTrackingEventInput, ProcessTrackingEventResult } from "@/events/processor.js";
import { CarrierError } from "@/lib/errors.js";
import {
  createDefaultCarrierAdapterFactory,
  createPollingEngine,
  sanitizePollingErrorMessage,
  type CarrierPollingConfig,
  type PollingEngineLogger
} from "@/polling/engine.js";

const carrierTimestamp = new Date("2026-05-06T10:00:00.000Z");

function normalizedEvent(overrides: Partial<NormalizedEvent> = {}): NormalizedEvent {
  const carrier = overrides.carrier ?? "dhl";
  const trackingNumber = overrides.trackingNumber ?? "DHL-TRACK-1";
  const carrierStatus = overrides.carrierStatus ?? "TRANSIT";

  return {
    carrier,
    trackingNumber,
    carrierStatus,
    normalizedStatus: overrides.normalizedStatus ?? "in_transit",
    description: overrides.description ?? "Processed at hub",
    location: overrides.location ?? "Berlin, DE",
    carrierTimestamp: overrides.carrierTimestamp ?? carrierTimestamp,
    dedupKey:
      overrides.dedupKey ??
      `${carrier}:${trackingNumber}:${carrierStatus}:${carrierTimestamp.toISOString()}`
  };
}

function pollingConfig(overrides: Partial<CarrierPollingConfig> = {}): CarrierPollingConfig {
  return {
    carrier: overrides.carrier ?? "dhl",
    pollIntervalMs: overrides.pollIntervalMs ?? 60_000,
    maxRetries: overrides.maxRetries ?? 2,
    backoffBaseMs: overrides.backoffBaseMs ?? 1,
    apiBaseUrl: overrides.apiBaseUrl ?? "https://carrier.example.test"
  };
}

function logger(): PollingEngineLogger {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
  };
}

describe("PollingEngine", () => {
  it("starts one independent interval for each enabled carrier config", async () => {
    const intervals: Array<{ intervalMs: number; run: () => void }> = [];
    const log = logger();
    const engine = createPollingEngine({
      loadEnabledCarrierConfigs: async () => [
        pollingConfig({ carrier: "dhl", pollIntervalMs: 1_000 }),
        pollingConfig({ carrier: "dpd", pollIntervalMs: 2_000 })
      ],
      queryActiveShipments: async () => [],
      adapters: {
        dhl: { carrier: "dhl", track: vi.fn() },
        dpd: { carrier: "dpd", track: vi.fn() }
      },
      processor: { process: vi.fn() },
      logger: log,
      intervalRunner: {
        setInterval: (run, intervalMs) => {
          intervals.push({ intervalMs, run });
          return intervalMs;
        },
        clearInterval: vi.fn()
      }
    });

    await engine.start();

    expect(intervals.map((interval) => interval.intervalMs)).toEqual([1_000, 2_000]);
    expect(log.info).toHaveBeenCalledWith(
      expect.objectContaining({ carriersStarted: 2 }),
      "Polling engine started"
    );

    engine.stop();
  });

  it("fails startup loudly when an enabled carrier has no registered adapter", async () => {
    const engine = createPollingEngine({
      loadEnabledCarrierConfigs: async () => [pollingConfig({ carrier: "gls" })],
      queryActiveShipments: async () => [],
      adapters: {},
      processor: { process: vi.fn() },
      logger: logger()
    });

    await expect(engine.start()).rejects.toThrow("No carrier adapter registered for gls");
  });

  it("polls active shipments, retries carrier calls, and processes returned events with shipment context", async () => {
    const firstEvent = normalizedEvent({ trackingNumber: "DHL-1", dedupKey: "dedup-1" });
    const duplicateEvent = normalizedEvent({ trackingNumber: "DHL-2", dedupKey: "dedup-2" });
    const adapter: CarrierAdapter = {
      carrier: "dhl",
      track: vi
        .fn()
        .mockRejectedValueOnce(new CarrierError("temporary carrier failure", { carrier: "dhl" }))
        .mockResolvedValueOnce([firstEvent])
        .mockResolvedValueOnce([duplicateEvent])
    };
    const process = vi
      .fn<(event: ProcessTrackingEventInput) => Promise<ProcessTrackingEventResult>>()
      .mockResolvedValueOnce({
        outcome: "processed",
        projectionUpdated: true,
        published: true
      })
      .mockResolvedValueOnce({
        outcome: "duplicate",
        projectionUpdated: false,
        published: false
      });
    const log = logger();
    const engine = createPollingEngine({
      loadEnabledCarrierConfigs: async () => [pollingConfig({ carrier: "dhl", maxRetries: 1 })],
      queryActiveShipments: async () => [
        { id: "shipment-1", trackingNumber: "DHL-1" },
        { id: "shipment-2", trackingNumber: "DHL-2" }
      ],
      adapters: { dhl: adapter },
      processor: { process },
      logger: log,
      batchSize: 1,
      sleep: async () => undefined
    });

    await engine.start();
    const result = await engine.runCarrierCycle("dhl");

    expect(result.status).toBe("completed");
    expect(adapter.track).toHaveBeenCalledTimes(3);
    expect(process).toHaveBeenCalledWith(
      expect.objectContaining({
        shipmentId: "shipment-1",
        trackingNumber: "DHL-1",
        carrier: "dhl",
        dedupKey: "dedup-1"
      })
    );
    expect(process).toHaveBeenCalledWith(
      expect.objectContaining({
        shipmentId: "shipment-2",
        trackingNumber: "DHL-2",
        carrier: "dhl",
        dedupKey: "dedup-2"
      })
    );
    expect(log.info).toHaveBeenCalledWith(
      expect.objectContaining({
        carrier: "dhl",
        shipmentsPolled: 2,
        eventsFound: 2,
        eventsDeduplicated: 1,
        errors: 1
      }),
      "Polling cycle summary"
    );

    engine.stop();
  });

  it("logs processor failures without crashing the carrier polling cycle", async () => {
    const event = normalizedEvent({ dedupKey: "dedup-failed" });
    const log = logger();
    const engine = createPollingEngine({
      loadEnabledCarrierConfigs: async () => [pollingConfig({ carrier: "dhl" })],
      queryActiveShipments: async () => [{ id: "shipment-1", trackingNumber: "DHL-1" }],
      adapters: { dhl: { carrier: "dhl", track: async () => [event] } },
      processor: {
        process: async () => ({
          outcome: "failed",
          dedupKey: "dedup-failed",
          projectionUpdated: false,
          published: false,
          error: new Error("db write failed")
        })
      },
      logger: log,
      sleep: async () => undefined
    });

    await engine.start();
    const result = await engine.runCarrierCycle("dhl");

    expect(result).toMatchObject({
      status: "completed",
      value: {
        carrier: "dhl",
        shipmentsPolled: 1,
        eventsFound: 1,
        eventsDeduplicated: 0,
        errors: 1
      }
    });
    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({ carrier: "dhl", shipmentId: "shipment-1", dedupKey: "dedup-failed" }),
      "Tracking event processing failed during poll cycle"
    );

    engine.stop();
  });

  it("reports safe runtime status, drains in-flight cycles on close, and guards missing DHL API key", async () => {
    let releaseCycle!: () => void;
    const cycleStarted = new Promise<void>((resolve) => {
      releaseCycle = resolve;
    });
    let finishCycle!: () => void;
    const cycleGate = new Promise<void>((resolve) => {
      finishCycle = resolve;
    });
    const engine = createPollingEngine({
      loadEnabledCarrierConfigs: async () => [pollingConfig({ carrier: "dpd", pollIntervalMs: 60_000 })],
      queryActiveShipments: async () => {
        releaseCycle();
        await cycleGate;
        return [];
      },
      adapters: { dpd: { carrier: "dpd", track: async () => [] } },
      processor: { process: vi.fn() },
      logger: logger()
    });

    await engine.start();
    expect(engine.getStatus()).toEqual({
      enabled: true,
      running: true,
      carriers: [
        {
          carrier: "dpd",
          pollIntervalMs: 60_000,
          running: true,
          lastCycleAt: null,
          lastCycleStatus: null,
          lastErrorMessage: null
        }
      ],
      lastCycleAt: null
    });

    const cyclePromise = engine.runCarrierCycle("dpd");
    await cycleStarted;
    let closed = false;
    const closePromise = engine.close().then(() => {
      closed = true;
    });
    expect(closed).toBe(false);
    finishCycle();
    await Promise.all([cyclePromise, closePromise]);
    expect(closed).toBe(true);
    expect(engine.getStatus().running).toBe(false);

    const factory = createDefaultCarrierAdapterFactory({
      server: { port: 0, host: "127.0.0.1", nodeEnv: "test", apiKeys: ["k"], demoMode: false },
      database: { url: "postgresql://localhost/tracking" },
      redis: { url: "redis://localhost:6379" },
      carriers: {
        dhl: { apiKey: "   ", apiBaseUrl: "https://api-eu.dhl.com/track/shipments", pollIntervalMs: 60_000 },
        dpd: { apiBaseUrl: "https://tracking.dpd.de/rest/plc/en_US", pollIntervalMs: 60_000 },
        gls: { apiBaseUrl: "https://gls-group.com/app/service/open/rest/EU/en/rstt001", pollIntervalMs: 60_000 }
      },
      polling: { enabled: true, batchSize: 10 },
      websocket: { maxConnections: 10, heartbeatIntervalMs: 30_000 },
      cleanup: { staleShipmentDays: 30, streamMaxLength: 10_000 },
      logging: { level: "error" }
    });
    expect(factory(pollingConfig({ carrier: "dhl" }))).toBeUndefined();
    expect(sanitizePollingErrorMessage("Failed https://secret.test/x api_key=abc123")).toBe(
      "Failed [url] api_key=[Redacted]"
    );
  });

  it("never arms interval timers if close() is called during in-flight start()", async () => {
    let resolveConfigs!: (configs: CarrierPollingConfig[]) => void;
    const configsPromise = new Promise<CarrierPollingConfig[]>((resolve) => {
      resolveConfigs = resolve;
    });
    const setIntervalSpy = vi.fn(() => "handle-1");
    const clearIntervalSpy = vi.fn();
    const engine = createPollingEngine({
      loadEnabledCarrierConfigs: () => configsPromise,
      queryActiveShipments: async () => [],
      adapters: { dhl: { carrier: "dhl", track: vi.fn() } },
      processor: { process: vi.fn() },
      logger: logger(),
      intervalRunner: {
        setInterval: setIntervalSpy,
        clearInterval: clearIntervalSpy
      }
    });

    const startPromise = engine.start();
    const closePromise = engine.close();
    await closePromise;

    resolveConfigs([pollingConfig({ carrier: "dhl", pollIntervalMs: 1_000 })]);
    await startPromise;

    expect(setIntervalSpy).not.toHaveBeenCalled();
    expect(engine.getStatus().running).toBe(false);
    expect(engine.getStatus().carriers).toEqual([]);
  });

  it("aborts mid-retry backoff sleep on close() without issuing further carrier attempts", async () => {
    let firstAttemptDone!: () => void;
    const firstAttemptPromise = new Promise<void>((resolve) => {
      firstAttemptDone = resolve;
    });
    let observedSignal: AbortSignal | undefined;
    const track = vi.fn(async (_trackingNumber: string, options?: { signal?: AbortSignal }) => {
      observedSignal = options?.signal;
      firstAttemptDone();
      throw new CarrierError("temporary outage", { carrier: "dhl", statusCode: 503 });
    });
    const engine = createPollingEngine({
      loadEnabledCarrierConfigs: async () => [
        pollingConfig({ carrier: "dhl", maxRetries: 3, backoffBaseMs: 60_000 })
      ],
      queryActiveShipments: async () => [
        { id: "shipment-1", trackingNumber: "DHL-1" },
        { id: "shipment-2", trackingNumber: "DHL-2" }
      ],
      adapters: { dhl: { carrier: "dhl", track } },
      processor: { process: vi.fn() },
      logger: logger(),
      batchSize: 1
    });

    await engine.start();
    const cyclePromise = engine.runCarrierCycle("dhl");
    await firstAttemptPromise;
    await new Promise((resolve) => setTimeout(resolve, 10));

    const startedAt = Date.now();
    await engine.close();
    await cyclePromise;

    expect(Date.now() - startedAt).toBeLessThan(1_000);
    expect(observedSignal?.aborted).toBe(true);
    expect(track).toHaveBeenCalledTimes(1);
    expect(engine.getStatus().running).toBe(false);
  });

  it("bounds close() with closeTimeoutMs when a poll cycle hangs", async () => {
    let cycleStarted!: () => void;
    const cycleStartedPromise = new Promise<void>((resolve) => {
      cycleStarted = resolve;
    });
    const log = logger();
    const engine = createPollingEngine({
      loadEnabledCarrierConfigs: async () => [pollingConfig({ carrier: "dpd" })],
      queryActiveShipments: async () => {
        cycleStarted();
        return await new Promise(() => undefined);
      },
      adapters: { dpd: { carrier: "dpd", track: vi.fn() } },
      processor: { process: vi.fn() },
      logger: log,
      closeTimeoutMs: 50
    });

    await engine.start();
    void engine.runCarrierCycle("dpd");
    await cycleStartedPromise;

    const startedAt = Date.now();
    await engine.close();
    const elapsedMs = Date.now() - startedAt;

    expect(elapsedMs).toBeLessThan(1_000);
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ activeCycles: 1, closeTimeoutMs: 50 }),
      "Polling engine close timed out before all active cycles drained"
    );
    expect(engine.getStatus().running).toBe(false);
  });

  it("redacts database/redis URIs, Bearer tokens, and quoted or unquoted secrets", () => {
    const pgUrl = ["postgresql", "://", "user", ":", "pass", "@host/db"].join("");
    const redisUrl = ["redis", "://", ":", "pass", "@host:6379"].join("");
    const bearerHeader = ["Authorization: ", "Bearer ", "eyJhbGciOiJIUzI1NiJ9", ".abc.def"].join("");
    const jsonSecrets = '{"apiKey":"' + ["sk", "123"].join("_") + '","token": "' + ["tok", "456"].join("_") + '"}';

    expect(sanitizePollingErrorMessage(`Failed connecting to ${pgUrl}`)).toBe(
      "Failed connecting to [url]"
    );
    expect(sanitizePollingErrorMessage(`Redis error ${redisUrl}`)).toBe(
      "Redis error [url]"
    );
    expect(sanitizePollingErrorMessage(`Header ${bearerHeader}`)).toBe(
      "Header Authorization: Bearer [Redacted]"
    );
    expect(sanitizePollingErrorMessage(jsonSecrets)).toBe(
      '{"apiKey":"[Redacted]","token": "[Redacted]"}'
    );
  });
});
