import { createClient, type RedisClientType } from "redis";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { trackingEventsStreamName, type TrackingEventStreamPayload } from "@/events/stream.js";
import {
  createInMemoryWebSocketConnectionRegistry,
  createRedisStreamBroadcaster,
  wsBroadcasterGroupName
} from "@/ws/broadcaster.js";
import { createRedisSubscriptionRegistry } from "@/ws/subscriptions.js";

const redisUrl = process.env.REDIS_URL ?? "redis://localhost:26379";
const prefix = `B014_${process.pid}_${Date.now()}`;

function payload(trackingNumber: string): TrackingEventStreamPayload {
  return {
    eventId: `${prefix}_event_1`,
    shipmentId: `${prefix}_shipment_1`,
    trackingNumber,
    dedupKey: `dhl:${trackingNumber}:TRANSIT:2026-05-05T10:30:00.000Z`,
    carrier: "dhl",
    carrierStatus: "TRANSIT",
    normalizedStatus: "in_transit",
    location: "Berlin, DE",
    description: "Processed at facility",
    carrierTimestamp: "2026-05-05T10:30:00.000Z",
    receivedAt: "2026-05-05T10:31:00.000Z"
  };
}

async function readPendingCount(redisClient: RedisClientType, streamName: string): Promise<number> {
  const raw = await redisClient.sendCommand(["XPENDING", streamName, wsBroadcasterGroupName]);
  if (!Array.isArray(raw) || typeof raw[0] !== "number") {
    throw new Error("Unexpected XPENDING response");
  }
  return raw[0];
}

describe("Redis Stream WebSocket broadcaster", () => {
  let redisClient: RedisClientType;
  let streamName: string;

  beforeEach(async () => {
    redisClient = createClient({ url: redisUrl });
    await redisClient.connect();
    streamName = `${trackingEventsStreamName}:${prefix}:${crypto.randomUUID()}`;
  });

  afterEach(async () => {
    const keys = await redisClient.keys(`ws:*${prefix}*`);
    if (keys.length > 0) {
      await redisClient.del(keys);
    }
    await redisClient.del(streamName);
    await redisClient.quit();
  });

  it("reads a new stream event, sends it to subscribed sockets, and acknowledges it", async () => {
    const trackingNumber = `${prefix}_TRACK_1`;
    const subscriptions = createRedisSubscriptionRegistry({ client: redisClient });
    const connections = createInMemoryWebSocketConnectionRegistry();
    const socket = { send: vi.fn() };
    connections.register("conn-1", socket);
    await subscriptions.subscribe("conn-1", [trackingNumber]);
    await redisClient.sendCommand(["XGROUP", "CREATE", streamName, wsBroadcasterGroupName, "$", "MKSTREAM"]);
    await redisClient.xAdd(streamName, "*", { payload: JSON.stringify(payload(trackingNumber)) });

    const broadcaster = createRedisStreamBroadcaster({
      client: redisClient,
      subscriptions,
      connections,
      streamName,
      consumerName: `${prefix}_consumer_1`,
      readBlockMs: 1
    });

    const result = await broadcaster.processNewMessages();

    expect(result.messages).toBe(1);
    expect(result.acked).toBe(1);
    expect(socket.send).toHaveBeenCalledWith(JSON.stringify(payload(trackingNumber)));
    await expect(readPendingCount(redisClient, streamName)).resolves.toBe(0);
  });

  it("logs and acknowledges malformed payloads instead of leaving them pending forever", async () => {
    await redisClient.sendCommand(["XGROUP", "CREATE", streamName, wsBroadcasterGroupName, "$", "MKSTREAM"]);
    await redisClient.xAdd(streamName, "*", { payload: "{" });
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const broadcaster = createRedisStreamBroadcaster({
      client: redisClient,
      subscriptions: createRedisSubscriptionRegistry({ client: redisClient }),
      connections: createInMemoryWebSocketConnectionRegistry(),
      streamName,
      consumerName: `${prefix}_consumer_2`,
      logger,
      readBlockMs: 1
    });

    const result = await broadcaster.processNewMessages();

    expect(result).toMatchObject({ messages: 1, acked: 1, malformed: 1 });
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ messageId: expect.any(String) }),
      "Malformed tracking event stream message acknowledged"
    );
    await expect(readPendingCount(redisClient, streamName)).resolves.toBe(0);
  });

  it("reclaims stuck pending messages with XAUTOCLAIM after the configured idle threshold", async () => {
    const trackingNumber = `${prefix}_TRACK_STUCK`;
    const subscriptions = createRedisSubscriptionRegistry({ client: redisClient });
    const connections = createInMemoryWebSocketConnectionRegistry();
    const socket = { send: vi.fn() };
    connections.register("conn-stuck", socket);
    await subscriptions.subscribe("conn-stuck", [trackingNumber]);
    await redisClient.sendCommand(["XGROUP", "CREATE", streamName, wsBroadcasterGroupName, "0", "MKSTREAM"]);
    await redisClient.xAdd(streamName, "*", { payload: JSON.stringify(payload(trackingNumber)) });
    await redisClient.sendCommand([
      "XREADGROUP",
      "GROUP",
      wsBroadcasterGroupName,
      `${prefix}_original_consumer`,
      "COUNT",
      "1",
      "STREAMS",
      streamName,
      ">"
    ]);

    const broadcaster = createRedisStreamBroadcaster({
      client: redisClient,
      subscriptions,
      connections,
      streamName,
      consumerName: `${prefix}_reclaiming_consumer`,
      autoClaimMinIdleMs: 0,
      readBlockMs: 1
    });

    const result = await broadcaster.reclaimStuckMessages();

    expect(result.messages).toBe(1);
    expect(result.acked).toBe(1);
    expect(socket.send).toHaveBeenCalledWith(JSON.stringify(payload(trackingNumber)));
    await expect(readPendingCount(redisClient, streamName)).resolves.toBe(0);
  });
});
