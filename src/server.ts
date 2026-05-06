import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import websocketPlugin from "@fastify/websocket";
import Fastify, {
  type FastifyInstance,
  type FastifyPluginAsync,
  type FastifyServerOptions
} from "fastify";
import { registerHealthRoutes, createPostgresHealthCheck, createRedisHealthCheck, type HealthRouteOptions } from "@/api/health.routes.js";
import { createApiKeyAuthMiddleware, type PublicRoute } from "@/api/middleware/auth.js";
import { registerErrorHandler } from "@/api/middleware/error-handler.js";
import { createRateLimitMiddleware, type RateLimitOptions } from "@/api/middleware/rate-limit.js";
import { registerShipmentsRoutes } from "@/api/shipments.routes.js";
import { registerStatsRoutes } from "@/api/stats.routes.js";
import { loadConfig, type AppConfig } from "@/config.js";
import { closeDatabaseClient, createDatabaseClient, type DatabaseClient } from "@/db/client.js";
import { createMaintenanceJobs } from "@/jobs/maintenance.js";
import { logger as appLogger } from "@/lib/logger.js";
import { registerWebSocketRoutes } from "@/ws/handler.js";

const requirePackageJson = createRequire(import.meta.url);
const packageJson = requirePackageJson(resolve(process.cwd(), "package.json")) as { version: string };

export type BuildServerOptions = {
  config?: AppConfig;
  databaseClient?: DatabaseClient;
  healthChecks?: HealthRouteOptions["checks"];
  logger?: FastifyServerOptions["logger"];
  plugins?: FastifyPluginAsync[];
  rateLimit?: RateLimitOptions | false;
};

const publicRoutes: PublicRoute[] = [
  { method: "GET", path: "/api/health" },
  { method: "GET", path: "/ws/track" }
];

export async function buildServer(options: BuildServerOptions = {}): Promise<FastifyInstance> {
  const config = options.config ?? loadConfig();
  const server = Fastify({
    logger: options.logger ?? true
  });
  const databaseClient = options.databaseClient ?? createDatabaseClient({ databaseUrl: config.database.url });
  const ownsDatabaseClient = options.databaseClient === undefined;

  await server.register(websocketPlugin);

  registerErrorHandler(server);

  await server.register(createApiKeyAuthMiddleware({
    apiKeys: config.server.apiKeys,
    publicRoutes
  }));

  if (options.rateLimit !== false) {
    await server.register(createRateLimitMiddleware({
      ...(options.rateLimit ?? {}),
      publicRoutes
    }));
  }

  await server.register(registerHealthRoutes, {
    version: packageJson.version,
    checks: options.healthChecks ?? {
      postgresql: createPostgresHealthCheck(databaseClient),
      redis: createRedisHealthCheck(config.redis.url)
    }
  });

  await server.register(registerShipmentsRoutes, { databaseClient });
  await server.register(registerStatsRoutes, { databaseClient });
  await server.register(registerWebSocketRoutes, {
    apiKeys: config.server.apiKeys,
    redisUrl: config.redis.url,
    maxConnections: config.websocket.maxConnections,
    heartbeatIntervalMs: config.websocket.heartbeatIntervalMs
  });

  for (const plugin of options.plugins ?? []) {
    await server.register(plugin);
  }

  server.addHook("onClose", async () => {
    if (ownsDatabaseClient) {
      await closeDatabaseClient(databaseClient);
    }
  });

  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = loadConfig();
  const databaseClient = createDatabaseClient({ databaseUrl: config.database.url });
  const server = await buildServer({ config, databaseClient });
  const maintenanceJobs = createMaintenanceJobs({
    db: databaseClient.db,
    redisUrl: config.redis.url,
    staleShipmentDays: config.cleanup.staleShipmentDays,
    streamMaxLength: config.cleanup.streamMaxLength,
    logger: appLogger
  });
  const { port, host } = config.server;

  server.addHook("onClose", async () => {
    await maintenanceJobs.stop();
    await closeDatabaseClient(databaseClient);
  });

  await server.listen({ port, host });
  maintenanceJobs.start();
}
