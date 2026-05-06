import { createClient, type RedisClientType } from "redis";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRedisSubscriptionRegistry } from "@/ws/subscriptions.js";

const redisUrl = process.env.REDIS_URL ?? "redis://localhost:26379";
const prefix = `B013_${process.pid}_${Date.now()}`;

describe("Redis WebSocket subscription registry", () => {
  let redisClient: RedisClientType;

  beforeEach(async () => {
    redisClient = createClient({ url: redisUrl });
    await redisClient.connect();
  });

  afterEach(async () => {
    const keys = await redisClient.keys(`ws:*${prefix}*`);
    if (keys.length > 0) {
      await redisClient.del(keys);
    }
    await redisClient.quit();
  });

  it("stores bidirectional connection and tracking number subscriptions in Redis sets", async () => {
    const registry = createRedisSubscriptionRegistry({ client: redisClient });
    const connectionId = `${prefix}_conn_1`;
    const trackingNumbers = [`${prefix}_DHL123`, `${prefix}_GLS456`];

    await registry.subscribe(connectionId, trackingNumbers);

    await expect(redisClient.sMembers(`ws:subscriptions:${connectionId}`)).resolves.toEqual(
      expect.arrayContaining(trackingNumbers)
    );
    await expect(redisClient.sMembers(`ws:tracking:${trackingNumbers[0]}`)).resolves.toEqual([connectionId]);
    await expect(registry.getConnectionIds(trackingNumbers[1])).resolves.toEqual([connectionId]);
  });

  it("removes both sides of an unsubscribe", async () => {
    const registry = createRedisSubscriptionRegistry({ client: redisClient });
    const connectionId = `${prefix}_conn_2`;
    const trackingNumber = `${prefix}_DHL999`;

    await registry.subscribe(connectionId, [trackingNumber]);
    await registry.unsubscribe(connectionId, [trackingNumber]);

    await expect(redisClient.sMembers(`ws:subscriptions:${connectionId}`)).resolves.toEqual([]);
    await expect(redisClient.sMembers(`ws:tracking:${trackingNumber}`)).resolves.toEqual([]);
  });

  it("cleans all subscription maps when a connection disconnects", async () => {
    const registry = createRedisSubscriptionRegistry({ client: redisClient });
    const connectionId = `${prefix}_conn_3`;
    const trackingNumbers = [`${prefix}_DPD123`, `${prefix}_DPD456`];

    await registry.subscribe(connectionId, trackingNumbers);
    await registry.removeConnection(connectionId);

    await expect(redisClient.sMembers(`ws:subscriptions:${connectionId}`)).resolves.toEqual([]);
    await expect(redisClient.sMembers(`ws:tracking:${trackingNumbers[0]}`)).resolves.toEqual([]);
    await expect(redisClient.sMembers(`ws:tracking:${trackingNumbers[1]}`)).resolves.toEqual([]);
  });
});
