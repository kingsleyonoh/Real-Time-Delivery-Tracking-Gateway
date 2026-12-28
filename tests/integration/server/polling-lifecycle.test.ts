import { createServer, type Server } from "node:http";
import { eq } from "drizzle-orm";
import { Client } from "pg";
import { createClient } from "redis";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDatabaseClient, createDatabaseClient, type DatabaseClient } from "@/db/client.js";
import { runMigrations } from "@/db/migrate.js";
import { carrierConfigs, shipments, trackingEvents } from "@/db/schema.js";
import { seedCarrierConfigs } from "@/db/seed.js";
import { trackingEventsStreamName } from "@/events/stream.js";
import { buildServer, closeServerWithResources } from "@/server.js";
import { apiKey, databaseUrl as defaultDatabaseUrl, redisUrl } from "../api/shipments.helpers.js";

const dbName = `polling_lifecycle_${process.pid}_${Date.now()}`;
const trackingNumber = "05123456789901";

function databaseUrlFor(name: string): string {
  const url = new URL(defaultDatabaseUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

function quoteIdentifier(identifier: string): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(identifier)) {
    throw new Error(`Unsafe SQL identifier: ${identifier}`);
  }
  return `"${identifier}"`;
}

async function waitForCondition(check: () => Promise<boolean>, timeoutMs = 4_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error(`Timed out waiting for condition after ${timeoutMs}ms`);
}

describe("server polling engine lifecycle and carrier_configs seed", () => {
  let adminClient: Client;
  let databaseClient: DatabaseClient;
  let mockCarrierServer: Server;
  let mockCarrierUrl: string;
  let mockMode: "ok" | "fail" = "ok";
  let mockRequests = 0;

  beforeEach(async () => {
    mockMode = "ok";
    mockRequests = 0;

    mockCarrierServer = createServer((_req, res) => {
      mockRequests += 1;
      if (mockMode === "fail") {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "temporary mock outage" }));
        return;
      }

      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        parcelLifeCycleResponse: {
          parcelLifeCycleData: {
            statusInfo: [
              {
                status: "IN_TRANSIT",
                description: "Sorted at mock hub",
                city: "Cologne",
                countryCode: "DE",
                dateTime: "2026-12-28T10:00:00.000Z"
              }
            ]
          }
        }
      }));
    });
    await new Promise<void>((resolve) => {
      mockCarrierServer.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = mockCarrierServer.address();
    if (!addr || typeof addr === "string") {
      throw new Error("Mock carrier server failed to bind a TCP port");
    }
    mockCarrierUrl = `http://127.0.0.1:${addr.port}/rest/plc/en_US`;

    adminClient = new Client({ connectionString: databaseUrlFor("postgres") });
    await adminClient.connect();
    await adminClient.query(`drop database if exists ${quoteIdentifier(dbName)}`);
    await adminClient.query(`create database ${quoteIdentifier(dbName)}`);

    databaseClient = createDatabaseClient({ databaseUrl: databaseUrlFor(dbName) });
    await runMigrations({ pool: databaseClient.pool });
  });

  afterEach(async () => {
    if (!databaseClient.pool.ended) {
      await closeDatabaseClient(databaseClient);
    }
    await adminClient.query(
      "select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()",
      [dbName]
    );
    await adminClient.query(`drop database if exists ${quoteIdentifier(dbName)}`);
    await adminClient.end();
    await new Promise<void>((resolve, reject) => {
      mockCarrierServer.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("seeds carrier_configs idempotently without overwriting operator edits", async () => {
    const first = await seedCarrierConfigs(databaseClient.db);
    expect(first.inserted).toEqual(["dhl", "dpd", "gls"]);
    expect(first.skipped).toEqual([]);
    expect(first.carriers.every((entry) => entry.enabled === false)).toBe(true);

    await databaseClient.db
      .update(carrierConfigs)
      .set({ pollIntervalMs: 12_345, enabled: true })
      .where(eq(carrierConfigs.carrier, "dpd"));

    const second = await seedCarrierConfigs(databaseClient.db, { enableCarriers: true });
    expect(second.inserted).toEqual([]);
    expect(second.skipped).toEqual(["dhl", "dpd", "gls"]);

    const rows = await databaseClient.db.select().from(carrierConfigs);
    expect(rows).toHaveLength(3);
    const dpd = rows.find((row) => row.carrier === "dpd");
    const dhl = rows.find((row) => row.carrier === "dhl");
    expect(dpd?.pollIntervalMs).toBe(12_345);
    expect(dpd?.enabled).toBe(true);
    expect(dhl?.enabled).toBe(false);
  });

  it("starts polling in buildServer, persists events and poll stats, exposes safe health, and stops cleanly", async () => {
    await seedCarrierConfigs(databaseClient.db);
    await databaseClient.db
      .update(carrierConfigs)
      .set({
        enabled: true,
        apiBaseUrl: mockCarrierUrl,
        pollIntervalMs: 100,
        maxRetries: 0,
        backoffBaseMs: 1
      })
      .where(eq(carrierConfigs.carrier, "dpd"));

    const [shipment] = await databaseClient.db
      .insert(shipments)
      .values({
        trackingNumber,
        carrier: "dpd",
        currentStatus: "registered"
      })
      .returning({ id: shipments.id });

    const server = await buildServer({
      logger: false,
      databaseClient,
      rateLimit: false,
      config: {
        server: {
          port: 0,
          host: "127.0.0.1",
          nodeEnv: "test",
          apiKeys: [apiKey],
          demoMode: false
        },
        database: { url: databaseUrlFor(dbName) },
        redis: { url: redisUrl },
        carriers: {
          dhl: {
            apiKey: "",
            apiBaseUrl: "https://api-eu.dhl.com/track/shipments",
            pollIntervalMs: 60_000
          },
          dpd: {
            apiBaseUrl: mockCarrierUrl,
            pollIntervalMs: 100
          },
          gls: {
            apiBaseUrl: "https://gls-group.com/app/service/open/rest/EU/en/rstt001",
            pollIntervalMs: 60_000
          }
        },
        polling: { enabled: true, batchSize: 10 },
        websocket: { maxConnections: 100, heartbeatIntervalMs: 30_000 },
        cleanup: { staleShipmentDays: 30, streamMaxLength: 10_000 },
        logging: { level: "error" }
      }
    });

    const redisClient = createClient({ url: redisUrl });
    await redisClient.connect();

    try {
      await server.ready();

      const healthBefore = await server.inject({ method: "GET", url: "/api/health" });
      expect(healthBefore.statusCode).toBe(200);
      const healthBody = healthBefore.json();
      expect(healthBody.polling).toMatchObject({
        enabled: true,
        running: true,
        carriers: [
          expect.objectContaining({ carrier: "dpd", pollIntervalMs: 100, running: true })
        ]
      });
      expect(JSON.stringify(healthBody)).not.toContain(apiKey);
      expect(JSON.stringify(healthBody)).not.toContain(mockCarrierUrl);

      await waitForCondition(async () => {
        const events = await databaseClient.db
          .select({ id: trackingEvents.id })
          .from(trackingEvents)
          .where(eq(trackingEvents.shipmentId, shipment!.id));
        const [configRow] = await databaseClient.db
          .select({ pollAttempts: carrierConfigs.pollAttempts })
          .from(carrierConfigs)
          .where(eq(carrierConfigs.carrier, "dpd"));
        return events.length === 1 && (configRow?.pollAttempts ?? 0) >= 1;
      });

      const [updatedShipment] = await databaseClient.db
        .select({ currentStatus: shipments.currentStatus })
        .from(shipments)
        .where(eq(shipments.id, shipment!.id));
      expect(updatedShipment?.currentStatus).toBe("in_transit");

      const statsOk = (await server.inject({
        method: "GET",
        url: "/api/stats",
        headers: { "x-api-key": apiKey }
      })).json();
      expect(statsOk.metrics_limitations).toEqual([]);
      expect(statsOk.carrier_stats.dpd.poll_attempts).toBeGreaterThanOrEqual(1);
      expect(statsOk.carrier_stats.dpd.errors).toBe(0);
      expect(statsOk.carrier_stats.dpd.error_rate).toBe(0);
      expect(statsOk.carrier_stats.dpd.last_polled_at).toEqual(expect.any(String));

      const streamLen = await redisClient.xLen(trackingEventsStreamName);
      expect(streamLen).toBeGreaterThanOrEqual(1);

      mockMode = "fail";
      await waitForCondition(async () => {
        const [configRow] = await databaseClient.db
          .select({ pollErrors: carrierConfigs.pollErrors })
          .from(carrierConfigs)
          .where(eq(carrierConfigs.carrier, "dpd"));
        return (configRow?.pollErrors ?? 0) >= 1;
      });

      const statsFail = (await server.inject({
        method: "GET",
        url: "/api/stats",
        headers: { "x-api-key": apiKey }
      })).json();
      expect(statsFail.carrier_stats.dpd.errors).toBeGreaterThanOrEqual(1);
      expect(statsFail.carrier_stats.dpd.error_rate).toBeGreaterThan(0);
      expect(statsFail.carrier_stats.dpd.error_rate).toBeLessThanOrEqual(1);
      expect(statsFail.carrier_stats.dpd.last_error_at).toEqual(expect.any(String));

      await server.close();
      const requestsAfterClose = mockRequests;
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(mockRequests).toBe(requestsAfterClose);
    } finally {
      await server.close().catch(() => undefined);
      await redisClient.del(trackingEventsStreamName).catch(() => undefined);
      await redisClient.quit();
    }
  }, 15_000);

  it("tears down maintenanceJobs, pollingEngine, and publisher strictly before closing databaseClient", async () => {
    await seedCarrierConfigs(databaseClient.db);
    await databaseClient.db
      .update(carrierConfigs)
      .set({
        enabled: true,
        apiBaseUrl: mockCarrierUrl,
        pollIntervalMs: 50,
        maxRetries: 0,
        backoffBaseMs: 1
      })
      .where(eq(carrierConfigs.carrier, "dpd"));

    await databaseClient.db.insert(shipments).values({
      trackingNumber: `${trackingNumber}_ORDER`,
      carrier: "dpd",
      currentStatus: "registered"
    });

    const events: string[] = [];
    let gateShipmentsQuery = true;
    let queryStarted!: () => void;
    const queryStartedPromise = new Promise<void>((resolve) => {
      queryStarted = resolve;
    });
    let releaseQuery!: () => void;
    const queryGate = new Promise<void>((resolve) => {
      releaseQuery = resolve;
    });

    const originalPoolEnd = databaseClient.pool.end.bind(databaseClient.pool);
    const originalPoolQuery = databaseClient.pool.query.bind(databaseClient.pool);
    const orderedPool = new Proxy(databaseClient.pool, {
      get(target, prop, receiver) {
        if (prop === "query") {
          return (...args: unknown[]) => {
            const firstArg = args[0];
            const sqlText =
              typeof firstArg === "string"
                ? firstArg
                : firstArg && typeof firstArg === "object" && "text" in firstArg
                  ? String((firstArg as { text: unknown }).text)
                  : "";

            if (gateShipmentsQuery && sqlText.includes('"shipments"')) {
              gateShipmentsQuery = false;
              events.push("shipments_query_started");
              queryStarted();
              return queryGate.then(async () => {
                const result = await (originalPoolQuery as (...queryArgs: unknown[]) => Promise<unknown>)(...args);
                events.push("shipments_query_finished");
                return result;
              });
            }

            return (originalPoolQuery as (...queryArgs: unknown[]) => unknown)(...args);
          };
        }

        if (prop === "end") {
          return async () => {
            events.push("db_pool_end");
            return await originalPoolEnd();
          };
        }

        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      }
    });

    const orderedDbClient: DatabaseClient = {
      db: databaseClient.db,
      pool: orderedPool
    };
    const originalDbQueryClient = (databaseClient.db as unknown as { $client: unknown }).$client;
    (databaseClient.db as unknown as { $client: unknown }).$client = orderedPool;

    // Also wrap session.client so Drizzle queries go through orderedPool
    const session = (databaseClient.db as unknown as { session?: { client?: unknown } }).session;
    const originalSessionClient = session?.client;
    if (session) {
      session.client = orderedPool;
    }

    const server = await buildServer({
      logger: false,
      databaseClient: orderedDbClient,
      rateLimit: false,
      config: {
        server: {
          port: 0,
          host: "127.0.0.1",
          nodeEnv: "test",
          apiKeys: [apiKey],
          demoMode: false
        },
        database: { url: databaseUrlFor(dbName) },
        redis: { url: redisUrl },
        carriers: {
          dhl: {
            apiKey: "",
            apiBaseUrl: "https://api-eu.dhl.com/track/shipments",
            pollIntervalMs: 60_000
          },
          dpd: {
            apiBaseUrl: mockCarrierUrl,
            pollIntervalMs: 50
          },
          gls: {
            apiBaseUrl: "https://gls-group.com/app/service/open/rest/EU/en/rstt001",
            pollIntervalMs: 60_000
          }
        },
        polling: { enabled: true, batchSize: 10 },
        websocket: { maxConnections: 100, heartbeatIntervalMs: 30_000 },
        cleanup: { staleShipmentDays: 30, streamMaxLength: 10_000 },
        logging: { level: "error" }
      }
    });

    try {
      await server.ready();
      await queryStartedPromise;

      const shutdownPromise = closeServerWithResources(server, {
        maintenanceJobs: {
          stop: async () => {
            events.push("maintenance_stop");
          }
        },
        databaseClient: orderedDbClient
      });

      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(events).toEqual(["shipments_query_started", "maintenance_stop"]);

      releaseQuery();
      await shutdownPromise;

      expect(events).toEqual([
        "shipments_query_started",
        "maintenance_stop",
        "shipments_query_finished",
        "db_pool_end"
      ]);
    } finally {
      releaseQuery();
      (databaseClient.db as unknown as { $client: unknown }).$client = originalDbQueryClient;
      if (session) {
        session.client = originalSessionClient;
      }
    }
  }, 15_000);
});
