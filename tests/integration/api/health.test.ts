import Fastify from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "@/server.js";
import { registerErrorHandler } from "@/api/middleware/error-handler.js";
import { registerHealthRoutes } from "@/api/health.routes.js";

function localDatabaseUrl(): string {
  const url = new URL("postgresql://localhost/tracking");
  url.username = "postgres";
  url.password = "postgres";
  url.port = process.env.POSTGRES_HOST_PORT ?? "5432";
  return url.toString();
}

const databaseUrl = process.env.DATABASE_URL ?? localDatabaseUrl();
const redisUrl = process.env.REDIS_URL
  ?? `redis://localhost:${process.env.REDIS_HOST_PORT ?? "6379"}`;

describe("health API", () => {
  let server: Awaited<ReturnType<typeof buildServer>> | ReturnType<typeof Fastify> | undefined;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = undefined;
    }
  });

  it("reports uptime, version, PostgreSQL, and Redis status from real services", async () => {
    server = await buildServer({
      logger: false,
      config: {
        server: {
          port: 0,
          host: "127.0.0.1",
          nodeEnv: "test",
          apiKeys: ["dev-key-1"],
          demoMode: false
        },
        database: { url: databaseUrl },
        redis: { url: redisUrl },
        carriers: {
          dhl: {
            apiKey: "test-dhl-key",
            apiBaseUrl: "https://api-eu.dhl.com/track/shipments",
            pollIntervalMs: 60_000
          },
          dpd: {
            apiBaseUrl: "https://tracking.dpd.de/rest/plc/en_US",
            pollIntervalMs: 60_000
          },
          gls: {
            apiBaseUrl: "https://gls-group.com/app/service/open/rest/EU/en/rstt001",
            pollIntervalMs: 60_000
          }
        },
        polling: { enabled: false, batchSize: 10 },
        websocket: { maxConnections: 1000, heartbeatIntervalMs: 30_000 },
        cleanup: { staleShipmentDays: 30, streamMaxLength: 10_000 },
        logging: { level: "error" }
      }
    });

    const response = await server.inject({ method: "GET", url: "/api/health" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: "ok",
      version: "0.1.0",
      checks: {
        postgresql: { status: "ok" },
        redis: { status: "ok" }
      },
      polling: {
        enabled: false,
        running: false,
        carriers: [],
        lastCycleAt: null
      }
    });
    expect(response.json().uptime).toEqual(expect.any(Number));
  });

  it("returns degraded when polling is enabled but not running", async () => {
    server = Fastify({ logger: false });
    registerErrorHandler(server);
    await server.register(registerHealthRoutes, {
      version: "0.1.0",
      checks: {
        postgresql: async () => ({ status: "ok" }),
        redis: async () => ({ status: "ok" })
      },
      getPollingStatus: () => ({
        enabled: true,
        running: false,
        carriers: [],
        lastCycleAt: null
      })
    });

    const response = await server.inject({ method: "GET", url: "/api/health" });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      status: "degraded",
      polling: { enabled: true, running: false }
    });
  });

  it("returns degraded when a dependency health check fails", async () => {
    server = Fastify({ logger: false });
    registerErrorHandler(server);
    await server.register(registerHealthRoutes, {
      version: "0.1.0",
      checks: {
        postgresql: async () => ({ status: "ok" }),
        redis: async () => ({ status: "down", message: "connection refused" })
      }
    });

    const response = await server.inject({ method: "GET", url: "/api/health" });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      status: "degraded",
      version: "0.1.0",
      checks: {
        postgresql: { status: "ok" },
        redis: { status: "down", message: "connection refused" }
      }
    });
  });
});
