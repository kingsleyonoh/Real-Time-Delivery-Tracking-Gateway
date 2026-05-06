import { randomUUID } from "node:crypto";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import type { RawData } from "ws";
import { ValidationError } from "@/lib/errors.js";
import {
  createInMemoryWebSocketConnectionRegistry,
  createRedisStreamBroadcaster,
  type RedisStreamBroadcaster,
  type WebSocketConnectionRegistry
} from "./broadcaster.js";
import {
  createRedisSubscriptionRegistry,
  type SubscriptionRegistry
} from "./subscriptions.js";

const subscribedErrorCode = "NOT_SUBSCRIBED";
const websocketActions = ["subscribe", "unsubscribe"] as const;

export type WebSocketAction = (typeof websocketActions)[number];

export type ParsedWebSocketMessage = {
  action: WebSocketAction;
  trackingNumbers: string[];
};

export type HeartbeatSocket = {
  on: (event: "pong", listener: () => void) => unknown;
  off?: (event: "pong", listener: () => void) => unknown;
  ping: () => void;
  terminate: () => void;
};

export type HeartbeatOptions = {
  connectionId: string;
  intervalMs: number;
  onStaleConnection: (connectionId: string) => void | Promise<void>;
  setIntervalFn?: typeof setInterval;
  clearIntervalFn?: typeof clearInterval;
};

export type RegisterWebSocketRoutesOptions = {
  apiKeys: string[];
  redisUrl: string;
  maxConnections: number;
  heartbeatIntervalMs: number;
  registry?: SubscriptionRegistry;
  connections?: WebSocketConnectionRegistry;
  broadcaster?: RedisStreamBroadcaster;
};

function rawMessageToString(message: string | RawData): string {
  if (typeof message === "string") {
    return message;
  }

  if (Array.isArray(message)) {
    return Buffer.concat(message).toString("utf8");
  }

  if (message instanceof ArrayBuffer) {
    return Buffer.from(message).toString("utf8");
  }

  return Buffer.from(message).toString("utf8");
}

function parseJsonObject(message: string | RawData): Record<string, unknown> {
  try {
    const parsed = JSON.parse(rawMessageToString(message)) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch (error) {
    throw new ValidationError("WebSocket message must be valid JSON", undefined, error);
  }

  throw new ValidationError("WebSocket message must be a JSON object");
}

function parseTrackingNumbers(value: unknown): string[] {
  if (!Array.isArray(value)) {
    throw new ValidationError("tracking_numbers must be an array", [
      { field: "tracking_numbers", issue: "Must be an array" }
    ]);
  }

  const normalized = value.map((trackingNumber) => {
    if (typeof trackingNumber !== "string" || trackingNumber.trim().length === 0) {
      throw new ValidationError("tracking_numbers must contain only non-empty strings", [
        { field: "tracking_numbers", issue: "Must contain only non-empty strings" }
      ]);
    }
    return trackingNumber.trim();
  });
  const deduplicated = [...new Set(normalized)];

  if (deduplicated.length === 0) {
    throw new ValidationError("tracking_numbers must include at least one tracking number", [
      { field: "tracking_numbers", issue: "Must include at least one tracking number" }
    ]);
  }

  return deduplicated;
}

function parseAction(value: unknown): WebSocketAction {
  if (value === "subscribe" || value === "unsubscribe") {
    return value;
  }

  throw new ValidationError("action must be one of: subscribe, unsubscribe", [
    { field: "action", issue: "Must be one of: subscribe, unsubscribe" }
  ]);
}

export function parseWebSocketMessage(message: string | RawData): ParsedWebSocketMessage {
  const parsed = parseJsonObject(message);

  return {
    action: parseAction(parsed.action),
    trackingNumbers: parseTrackingNumbers(parsed.tracking_numbers)
  };
}

export function startWebSocketHeartbeat(socket: HeartbeatSocket, options: HeartbeatOptions): () => void {
  const setIntervalFn = options.setIntervalFn ?? setInterval;
  const clearIntervalFn = options.clearIntervalFn ?? clearInterval;
  let isAlive = true;
  const markAlive = (): void => {
    isAlive = true;
  };

  socket.on("pong", markAlive);
  const interval = setIntervalFn(() => {
    if (!isAlive) {
      clearIntervalFn(interval);
      socket.terminate();
      void options.onStaleConnection(options.connectionId);
      return;
    }

    isAlive = false;
    socket.ping();
  }, options.intervalMs);

  return () => {
    clearIntervalFn(interval);
    socket.off?.("pong", markAlive);
  };
}

function readQueryApiKey(request: FastifyRequest): string | undefined {
  const url = new URL(request.url, "http://localhost");
  const apiKey = url.searchParams.get("apiKey")?.trim();
  return apiKey ? apiKey : undefined;
}

function sendHandshakeError(reply: FastifyReply, message: string): void {
  reply.status(401).send({
    error: {
      code: "UNAUTHORIZED",
      message
    }
  });
}

function sendJson(socket: { send: (data: string) => void }, payload: unknown): void {
  socket.send(JSON.stringify(payload));
}

async function handleClientMessage(
  registry: SubscriptionRegistry,
  connectionId: string,
  socket: { send: (data: string) => void },
  message: string | RawData
): Promise<void> {
  try {
    const parsed = parseWebSocketMessage(message);

    if (parsed.action === "subscribe") {
      await registry.subscribe(connectionId, parsed.trackingNumbers);
      sendJson(socket, {
        type: "ack",
        action: "subscribe",
        tracking_numbers: parsed.trackingNumbers
      });
      return;
    }

    const current = new Set(await registry.getTrackingNumbers(connectionId));
    const missingTrackingNumber = parsed.trackingNumbers.find((trackingNumber) => !current.has(trackingNumber));

    if (missingTrackingNumber) {
      sendJson(socket, {
        type: "error",
        code: subscribedErrorCode,
        message: `Connection is not subscribed to tracking number ${missingTrackingNumber}`
      });
      return;
    }

    await registry.unsubscribe(connectionId, parsed.trackingNumbers);
    sendJson(socket, {
      type: "ack",
      action: "unsubscribe",
      tracking_numbers: parsed.trackingNumbers
    });
  } catch (error) {
    if (error instanceof ValidationError) {
      sendJson(socket, {
        type: "error",
        code: error.code,
        message: error.message,
        details: error.details
      });
      return;
    }

    throw error;
  }
}

export const registerWebSocketRoutes: FastifyPluginAsync<RegisterWebSocketRoutesOptions> = async (server, options) => {
  const validApiKeys = new Set(options.apiKeys);
  const registry = options.registry ?? createRedisSubscriptionRegistry({ redisUrl: options.redisUrl });
  const connections = options.connections ?? createInMemoryWebSocketConnectionRegistry();
  const broadcaster = options.broadcaster ?? createRedisStreamBroadcaster({
    redisUrl: options.redisUrl,
    subscriptions: registry,
    connections,
    logger: server.log
  });
  const activeConnections = new Set<string>();

  await broadcaster.start();

  server.addHook("onClose", async () => {
    await broadcaster.stop();
    await Promise.all([...activeConnections].map((connectionId) => registry.removeConnection(connectionId)));
    activeConnections.clear();
    connections.clear();
    await registry.close();
  });

  server.get("/ws/track", {
    websocket: true,
    preValidation: async (request, reply) => {
      const apiKey = readQueryApiKey(request);

      if (!apiKey) {
        sendHandshakeError(reply, "Missing API key");
        return;
      }

      if (!validApiKeys.has(apiKey)) {
        sendHandshakeError(reply, "Invalid API key");
        return;
      }

      if (activeConnections.size >= options.maxConnections) {
        reply.status(429).send({
          error: {
            code: "RATE_LIMITED",
            message: "Maximum WebSocket connections reached"
          }
        });
      }
    }
  }, (socket) => {
    const connectionId = randomUUID();
    activeConnections.add(connectionId);
    connections.register(connectionId, socket);
    let cleaned = false;

    const cleanupConnection = async (): Promise<void> => {
      if (cleaned) {
        return;
      }

      cleaned = true;
      activeConnections.delete(connectionId);
      connections.unregister(connectionId);
      await registry.removeConnection(connectionId);
    };
    const stopHeartbeat = startWebSocketHeartbeat(socket, {
      connectionId,
      intervalMs: options.heartbeatIntervalMs,
      onStaleConnection: cleanupConnection
    });

    socket.on("message", (message) => {
      void handleClientMessage(registry, connectionId, socket, message).catch((error: unknown) => {
        server.log.error({ err: error, connectionId }, "Unhandled WebSocket message error");
        sendJson(socket, {
          type: "error",
          code: "INTERNAL_SERVER_ERROR",
          message: "Internal WebSocket error"
        });
      });
    });

    socket.on("close", () => {
      stopHeartbeat();
      void cleanupConnection().catch((error: unknown) => {
        server.log.error({ err: error, connectionId }, "Failed to clean WebSocket connection");
      });
    });
  });
};
