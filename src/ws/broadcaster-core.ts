import type { TrackingEventStreamPayload } from "@/events/stream.js";
import { logger as defaultLogger } from "@/lib/logger.js";
import type { SubscriptionRegistry } from "./subscriptions.js";

export const wsBroadcasterGroupName = "ws-broadcaster";
export const wsBroadcasterDefaultAutoClaimMinIdleMs = 60_000;

export type WebSocketSendTarget = {
  send: (data: string) => unknown;
};

export type WebSocketConnectionRegistry = {
  register: (connectionId: string, socket: WebSocketSendTarget) => void;
  unregister: (connectionId: string) => void;
  get: (connectionId: string) => WebSocketSendTarget | undefined;
  clear: () => void;
};

export type BroadcasterLogger = {
  info: (object: Record<string, unknown>, message?: string) => void;
  warn: (object: Record<string, unknown>, message?: string) => void;
  error: (object: Record<string, unknown>, message?: string) => void;
};

export type RedisStreamConsumerClient = {
  isOpen?: boolean;
  connect?: () => Promise<unknown>;
  quit?: () => Promise<unknown>;
  sendCommand: (args: string[]) => Promise<unknown>;
};

export type BroadcastTrackingEventResult = {
  subscribers: number;
  sent: number;
  staleConnections: number;
  failedSends: number;
};

export type BroadcastTrackingEventOptions = {
  subscriptions: Pick<SubscriptionRegistry, "getConnectionIds">;
  connections: WebSocketConnectionRegistry;
  logger?: BroadcasterLogger;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function fieldsToRecord(fields: string[]): Record<string, string> {
  const record: Record<string, string> = {};

  for (let index = 0; index < fields.length; index += 2) {
    const key = fields[index];
    const value = fields[index + 1];

    if (key !== undefined && value !== undefined) {
      record[key] = value;
    }
  }

  return record;
}

function assertStreamPayload(value: unknown): TrackingEventStreamPayload {
  if (!isRecord(value) || typeof value.trackingNumber !== "string" || value.trackingNumber.length === 0) {
    throw new Error("Tracking event stream payload must include trackingNumber");
  }

  return value as TrackingEventStreamPayload;
}

export function hasMessage(message: unknown): message is { message: string } {
  return isRecord(message) && typeof message.message === "string";
}

export function parseTrackingEventStreamFields(fields: string[]): TrackingEventStreamPayload {
  const message = fieldsToRecord(fields);

  if (!message.payload) {
    throw new Error("Tracking event stream message must include payload field");
  }

  try {
    return assertStreamPayload(JSON.parse(message.payload) as unknown);
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error("Tracking event stream payload must be valid JSON", { cause: error });
    }

    throw error;
  }
}

export function createInMemoryWebSocketConnectionRegistry(): WebSocketConnectionRegistry {
  const sockets = new Map<string, WebSocketSendTarget>();

  return {
    register(connectionId: string, socket: WebSocketSendTarget): void {
      sockets.set(connectionId, socket);
    },
    unregister(connectionId: string): void {
      sockets.delete(connectionId);
    },
    get(connectionId: string): WebSocketSendTarget | undefined {
      return sockets.get(connectionId);
    },
    clear(): void {
      sockets.clear();
    }
  };
}

export async function broadcastTrackingEvent(
  payload: TrackingEventStreamPayload,
  options: BroadcastTrackingEventOptions
): Promise<BroadcastTrackingEventResult> {
  const log = options.logger ?? defaultLogger;
  const connectionIds = await options.subscriptions.getConnectionIds(payload.trackingNumber);
  let sent = 0;
  let staleConnections = 0;
  let failedSends = 0;
  const serializedPayload = JSON.stringify(payload);

  for (const connectionId of connectionIds) {
    const socket = options.connections.get(connectionId);

    if (!socket) {
      staleConnections += 1;
      log.warn({ connectionId, trackingNumber: payload.trackingNumber }, "Skipping stale WebSocket subscription");
      continue;
    }

    try {
      socket.send(serializedPayload);
      sent += 1;
    } catch (error) {
      failedSends += 1;
      log.error({ err: error, connectionId, trackingNumber: payload.trackingNumber }, "WebSocket event send failed");
    }
  }

  return {
    subscribers: connectionIds.length,
    sent,
    staleConnections,
    failedSends
  };
}
