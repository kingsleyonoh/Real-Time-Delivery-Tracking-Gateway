import { createClient } from "redis";
import { trackingEventsStreamName, type TrackingEventStreamPayload } from "@/events/stream.js";
import { logger as defaultLogger } from "@/lib/logger.js";
import type { SubscriptionRegistry } from "./subscriptions.js";
import {
  broadcastTrackingEvent,
  hasMessage,
  parseTrackingEventStreamFields,
  wsBroadcasterDefaultAutoClaimMinIdleMs,
  wsBroadcasterGroupName,
  type BroadcastTrackingEventOptions,
  type BroadcasterLogger,
  type RedisStreamConsumerClient,
  type WebSocketConnectionRegistry
} from "./broadcaster-core.js";

export {
  broadcastTrackingEvent,
  createInMemoryWebSocketConnectionRegistry,
  parseTrackingEventStreamFields,
  wsBroadcasterDefaultAutoClaimMinIdleMs,
  wsBroadcasterGroupName,
  type BroadcastTrackingEventOptions,
  type BroadcastTrackingEventResult,
  type BroadcasterLogger,
  type RedisStreamConsumerClient,
  type WebSocketConnectionRegistry,
  type WebSocketSendTarget
} from "./broadcaster-core.js";

export type ProcessStreamResult = {
  messages: number;
  acked: number;
  malformed: number;
  sent: number;
  failedSends: number;
  staleConnections: number;
};

export type CreateRedisStreamBroadcasterOptions = BroadcastTrackingEventOptions & {
  client?: RedisStreamConsumerClient;
  redisUrl?: string;
  streamName?: string;
  groupName?: string;
  consumerName?: string;
  autoClaimMinIdleMs?: number;
  batchSize?: number;
  readBlockMs?: number;
};

export type RedisStreamBroadcaster = {
  start: () => Promise<void>;
  stop: () => Promise<void>;
  processNewMessages: () => Promise<ProcessStreamResult>;
  reclaimStuckMessages: () => Promise<ProcessStreamResult>;
};

type StreamEntry = {
  id: string;
  fields: string[];
};

function createEmptyResult(): ProcessStreamResult {
  return {
    messages: 0,
    acked: 0,
    malformed: 0,
    sent: 0,
    failedSends: 0,
    staleConnections: 0
  };
}

function normalizeRedisError(error: unknown): string {
  return hasMessage(error) ? error.message : String(error);
}

async function ensureConnected(client: RedisStreamConsumerClient): Promise<void> {
  if (client.isOpen === false && client.connect) {
    await client.connect();
  }
}

function parseReadGroupResponse(response: unknown): StreamEntry[] {
  if (!Array.isArray(response)) {
    return [];
  }

  const entries: StreamEntry[] = [];
  for (const streamResult of response) {
    if (!Array.isArray(streamResult) || !Array.isArray(streamResult[1])) {
      continue;
    }

    for (const rawEntry of streamResult[1]) {
      if (
        Array.isArray(rawEntry) &&
        typeof rawEntry[0] === "string" &&
        Array.isArray(rawEntry[1]) &&
        rawEntry[1].every((field) => typeof field === "string")
      ) {
        entries.push({ id: rawEntry[0], fields: rawEntry[1] });
      }
    }
  }

  return entries;
}

function parseAutoClaimResponse(response: unknown): StreamEntry[] {
  if (!Array.isArray(response) || !Array.isArray(response[1])) {
    return [];
  }

  return parseReadGroupResponse([["autoclaimed", response[1]]]);
}

export function createRedisStreamBroadcaster(
  options: CreateRedisStreamBroadcasterOptions
): RedisStreamBroadcaster {
  const streamName = options.streamName ?? trackingEventsStreamName;
  const groupName = options.groupName ?? wsBroadcasterGroupName;
  const consumerName = options.consumerName ?? `ws-broadcaster-${process.pid}`;
  const autoClaimMinIdleMs = options.autoClaimMinIdleMs ?? wsBroadcasterDefaultAutoClaimMinIdleMs;
  const batchSize = options.batchSize ?? 25;
  const readBlockMs = options.readBlockMs ?? 1000;
  const log = options.logger ?? defaultLogger;
  const client = options.client ?? createClient({ url: options.redisUrl });
  const ownsClient = options.client === undefined;
  let running = false;
  let loopPromise: Promise<void> | undefined;

  async function ensureConsumerGroup(): Promise<void> {
    await ensureConnected(client);

    try {
      await client.sendCommand(["XGROUP", "CREATE", streamName, groupName, "$", "MKSTREAM"]);
    } catch (error) {
      if (!normalizeRedisError(error).includes("BUSYGROUP")) {
        throw error;
      }
    }
  }

  async function acknowledge(messageId: string): Promise<number> {
    const result = await client.sendCommand(["XACK", streamName, groupName, messageId]);
    return typeof result === "number" ? result : 0;
  }

  async function handleEntries(entries: StreamEntry[]): Promise<ProcessStreamResult> {
    const result = createEmptyResult();

    for (const entry of entries) {
      result.messages += 1;
      let payload: TrackingEventStreamPayload;

      try {
        payload = parseTrackingEventStreamFields(entry.fields);
      } catch (error) {
        result.malformed += 1;
        result.acked += await acknowledge(entry.id);
        log.error({ err: error, messageId: entry.id, streamName }, "Malformed tracking event stream message acknowledged");
        continue;
      }

      const broadcast = await broadcastTrackingEvent(payload, {
        subscriptions: options.subscriptions,
        connections: options.connections,
        logger: log
      });
      result.sent += broadcast.sent;
      result.failedSends += broadcast.failedSends;
      result.staleConnections += broadcast.staleConnections;
      result.acked += await acknowledge(entry.id);
    }

    return result;
  }

  async function processNewMessages(): Promise<ProcessStreamResult> {
    await ensureConsumerGroup();
    const response = await client.sendCommand([
      "XREADGROUP",
      "GROUP",
      groupName,
      consumerName,
      "COUNT",
      String(batchSize),
      "BLOCK",
      String(readBlockMs),
      "STREAMS",
      streamName,
      ">"
    ]);

    return handleEntries(parseReadGroupResponse(response));
  }

  async function reclaimStuckMessages(): Promise<ProcessStreamResult> {
    await ensureConsumerGroup();
    const response = await client.sendCommand([
      "XAUTOCLAIM",
      streamName,
      groupName,
      consumerName,
      String(autoClaimMinIdleMs),
      "0-0",
      "COUNT",
      String(batchSize)
    ]);

    return handleEntries(parseAutoClaimResponse(response));
  }

  async function runLoop(): Promise<void> {
    while (running) {
      try {
        await reclaimStuckMessages();
        await processNewMessages();
      } catch (error) {
        log.error({ err: error, streamName, groupName, consumerName }, "WebSocket broadcaster loop failed");
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
  }

  return {
    async start(): Promise<void> {
      if (running) {
        return;
      }

      await ensureConsumerGroup();
      running = true;
      loopPromise = runLoop();
    },
    async stop(): Promise<void> {
      running = false;
      await loopPromise;

      if (ownsClient && client.isOpen !== false && client.quit) {
        await client.quit();
      }
    },
    processNewMessages,
    reclaimStuckMessages
  };
}
