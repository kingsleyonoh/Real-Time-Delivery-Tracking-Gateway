import { sql } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { createClient } from "redis";
import type { DatabaseClient } from "@/db/client.js";
import type { PollingEngineStatus } from "@/polling/engine.js";

export type HealthCheckStatus = "ok" | "down";

export type HealthCheckResult = {
  status: HealthCheckStatus;
  message?: string;
};

export type HealthRouteOptions = {
  version: string;
  checks: {
    postgresql: () => Promise<HealthCheckResult>;
    redis: () => Promise<HealthCheckResult>;
  };
  getPollingStatus?: () => PollingEngineStatus;
};

export type HealthResponse = {
  status: "ok" | "degraded";
  uptime: number;
  version: string;
  checks: {
    postgresql: HealthCheckResult;
    redis: HealthCheckResult;
  };
  polling?: PollingEngineStatus;
};

export function createPostgresHealthCheck(client: DatabaseClient): () => Promise<HealthCheckResult> {
  return async () => {
    try {
      await client.db.execute(sql`select 1`);
      return { status: "ok" };
    } catch (error) {
      const message = error instanceof Error ? error.message : "PostgreSQL health check failed";
      return { status: "down", message };
    }
  };
}

export function createRedisHealthCheck(redisUrl: string): () => Promise<HealthCheckResult> {
  return async () => {
    const client = createClient({ url: redisUrl });

    try {
      await client.connect();
      await client.ping();
      return { status: "ok" };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Redis health check failed";
      return { status: "down", message };
    } finally {
      if (client.isOpen) {
        await client.quit();
      }
    }
  };
}

export const registerHealthRoutes: FastifyPluginAsync<HealthRouteOptions> = async (server, options) => {
  server.get("/api/health", async (_request, reply) => {
    const [postgresql, redis] = await Promise.all([
      options.checks.postgresql(),
      options.checks.redis()
    ]);
    const polling = options.getPollingStatus?.();
    const pollingHealthy = !polling || !polling.enabled || polling.running;
    const status = postgresql.status === "ok" && redis.status === "ok" && pollingHealthy ? "ok" : "degraded";
    const response: HealthResponse = {
      status,
      uptime: process.uptime(),
      version: options.version,
      checks: { postgresql, redis },
      ...(polling ? { polling } : {})
    };

    reply.status(status === "ok" ? 200 : 503).send(response);
  });
};
