import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import websocketPlugin from "@fastify/websocket";
import Fastify, {
  type FastifyInstance,
  type FastifyPluginAsync,
  type FastifyServerOptions
} from "fastify";
import {
  registerHealthRoutes,
  createPostgresHealthCheck,
  createRedisHealthCheck,
  type HealthRouteOptions
} from "@/api/health.routes.js";
import { createApiKeyAuthMiddleware, type PublicRoute } from "@/api/middleware/auth.js";
import { registerErrorHandler } from "@/api/middleware/error-handler.js";
import { createRateLimitMiddleware, type RateLimitOptions } from "@/api/middleware/rate-limit.js";
import { registerShipmentsRoutes } from "@/api/shipments.routes.js";
import { registerStatsRoutes } from "@/api/stats.routes.js";
import { loadConfig, type AppConfig } from "@/config.js";
import { closeDatabaseClient, createDatabaseClient, type DatabaseClient } from "@/db/client.js";
import { seedCarrierConfigs } from "@/db/seed.js";
import { createEventProcessor } from "@/events/processor.js";
import { createRedisStreamPublisher, type TrackingEventPublisher } from "@/events/stream.js";
import { createMaintenanceJobs, type MaintenanceJobs } from "@/jobs/maintenance.js";
import { logger as appLogger } from "@/lib/logger.js";
import {
  createDefaultCarrierAdapterFactory,
  createPollingEngine,
  loadEnabledCarrierPollingConfigs,
  queryActiveShipmentsForCarrier,
  recordCarrierPollStats,
  type PollingEngine,
  type PollingEngineStatus
} from "@/polling/engine.js";
import { registerWebSocketRoutes } from "@/ws/handler.js";

const requirePackageJson = createRequire(import.meta.url);
const packageJson = requirePackageJson(resolve(process.cwd(), "package.json")) as { version: string };

export type BuildServerOptions = {
  config?: AppConfig;
  databaseClient?: DatabaseClient;
  closeDatabase?: boolean;
  healthChecks?: HealthRouteOptions["checks"];
  logger?: FastifyServerOptions["logger"];
  plugins?: FastifyPluginAsync[];
  pollingEngine?: PollingEngine;
  pollingEnabled?: boolean;
  publisher?: TrackingEventPublisher;
  rateLimit?: RateLimitOptions | false;
};

const publicRoutes: PublicRoute[] = [
  { method: "GET", path: "/api/health" },
  { method: "GET", path: "/ws/track" }
];

const disabledPollingStatus: PollingEngineStatus = {
  enabled: false,
  running: false,
  carriers: [],
  lastCycleAt: null
};

export async function buildServer(options: BuildServerOptions = {}): Promise<FastifyInstance> {
  const config = options.config ?? loadConfig();
  const server = Fastify({
    logger: options.logger ?? true
  });
  const databaseClient = options.databaseClient ?? createDatabaseClient({ databaseUrl: config.database.url });
  const ownsDatabaseClient = options.closeDatabase ?? options.databaseClient === undefined;
  const pollingEnabled = options.pollingEnabled ?? config.polling.enabled;
  const ownsPollingEngine = options.pollingEngine === undefined && pollingEnabled;
  const ownsPublisher = ownsPollingEngine && options.publisher === undefined;

  const publisher = ownsPollingEngine
    ? (options.publisher ?? createRedisStreamPublisher({ redisUrl: config.redis.url }))
    : options.publisher;

  const pollingEngine = options.pollingEngine ?? (ownsPollingEngine && publisher
    ? createPollingEngine({
        loadEnabledCarrierConfigs: () => loadEnabledCarrierPollingConfigs(databaseClient.db),
        queryActiveShipments: (carrier) => queryActiveShipmentsForCarrier(databaseClient.db, carrier),
        processor: createEventProcessor({
          db: databaseClient.db,
          publisher,
          logger: appLogger
        }),
        adapterFactory: createDefaultCarrierAdapterFactory(config),
        onCycleComplete: (summary) => recordCarrierPollStats(databaseClient.db, summary),
        batchSize: config.polling.batchSize,
        logger: appLogger
      })
    : undefined);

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
    },
    getPollingStatus: () => (pollingEngine ? pollingEngine.getStatus() : disabledPollingStatus)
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

  if (pollingEngine && ownsPollingEngine) {
    server.addHook("onReady", async () => {
      await pollingEngine.start();
    });
  }

  server.addHook("onClose", async () => {
    const errors: unknown[] = [];

    if (ownsPollingEngine && pollingEngine) {
      try {
        await pollingEngine.close();
      } catch (error) {
        errors.push(error);
      }
    }

    if (ownsPublisher && publisher) {
      try {
        await publisher.close();
      } catch (error) {
        errors.push(error);
      }
    }

    if (ownsDatabaseClient) {
      try {
        await closeDatabaseClient(databaseClient);
      } catch (error) {
        errors.push(error);
      }
    }

    throwShutdownErrors(errors, "Multiple errors occurred while closing server resources");
  });

  return server;
}

export type ShutdownResources = {
  maintenanceJobs?: Pick<MaintenanceJobs, "stop">;
  databaseClient?: DatabaseClient;
};

function throwShutdownErrors(errors: unknown[], message: string): void {
  if (errors.length === 1) {
    throw errors[0];
  }
  if (errors.length > 1) {
    throw new AggregateError(errors, message);
  }
}

export async function closeServerWithResources(
  server: FastifyInstance | undefined,
  resources: ShutdownResources
): Promise<void> {
  const errors: unknown[] = [];

  if (resources.maintenanceJobs) {
    try {
      await resources.maintenanceJobs.stop();
    } catch (error) {
      errors.push(error);
    }
  }

  if (server) {
    try {
      await server.close();
    } catch (error) {
      errors.push(error);
    }
  }

  if (resources.databaseClient) {
    try {
      await closeDatabaseClient(resources.databaseClient);
    } catch (error) {
      errors.push(error);
    }
  }

  throwShutdownErrors(errors, "Multiple errors occurred during graceful shutdown");
}

function registerSignalHandlers(server: FastifyInstance, resources: ShutdownResources): void {
  let shuttingDown = false;

  const handleSignal = (signal: NodeJS.Signals): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    appLogger.info({ signal }, "Received shutdown signal; closing server");
    void closeServerWithResources(server, resources).then(
      () => {
        appLogger.info({ signal }, "Server closed cleanly");
        process.exit(0);
      },
      (error: unknown) => {
        appLogger.error({ signal, error }, "Error during graceful shutdown");
        process.exit(1);
      }
    );
  };

  process.once("SIGINT", handleSignal);
  process.once("SIGTERM", handleSignal);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = loadConfig();
  const databaseClient = createDatabaseClient({ databaseUrl: config.database.url });
  let server: FastifyInstance | undefined;
  let maintenanceJobs: MaintenanceJobs | undefined;

  try {
    await seedCarrierConfigs(databaseClient.db, {
      carriers: config.carriers,
      enableCarriers: false,
      logger: appLogger
    });
    server = await buildServer({ config, databaseClient });
    maintenanceJobs = createMaintenanceJobs({
      db: databaseClient.db,
      redisUrl: config.redis.url,
      staleShipmentDays: config.cleanup.staleShipmentDays,
      streamMaxLength: config.cleanup.streamMaxLength,
      logger: appLogger
    });
    const { port, host } = config.server;

    registerSignalHandlers(server, { maintenanceJobs, databaseClient });
    await server.listen({ port, host });
    maintenanceJobs.start();
  } catch (error) {
    appLogger.error({ error }, "Failed to start server");
    await closeServerWithResources(server, { maintenanceJobs, databaseClient }).catch((cleanupError: unknown) => {
      appLogger.error({ error: cleanupError }, "Error while cleaning up after failed startup");
    });
    process.exit(1);
  }
}
