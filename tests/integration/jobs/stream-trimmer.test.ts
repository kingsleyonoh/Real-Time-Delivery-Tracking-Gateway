import { createClient, type RedisClientType } from "redis";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { trimTrackingEventsStream } from "@/jobs/stream-trimmer.js";

const redisUrl = process.env.REDIS_URL ?? "redis://localhost:26379";
const streamName = `tracking:events:b015:${process.pid}:${Date.now()}`;

describe("Redis tracking event stream trimmer", () => {
  let client: RedisClientType;

  beforeEach(async () => {
    client = createClient({ url: redisUrl });
    await client.connect();
  });

  afterEach(async () => {
    await client.del(streamName);
    await client.quit();
  });

  it("trims the tracking event stream to the configured maximum length", async () => {
    for (let index = 0; index < 105; index += 1) {
      await client.xAdd(streamName, "*", { payload: JSON.stringify({ index }) });
    }

    const result = await trimTrackingEventsStream({
      client,
      streamName,
      maxLength: 100
    });
    const length = await client.xLen(streamName);

    expect(result.trimmedCount).toBe(5);
    expect(length).toBe(100);
  });
});
