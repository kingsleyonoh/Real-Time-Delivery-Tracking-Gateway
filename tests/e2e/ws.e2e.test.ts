import { createClient, type RedisClientType } from "redis";
import WebSocket, { type RawData } from "ws";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { trackingEventsStreamName, type TrackingEventStreamPayload } from "@/events/stream.js";
import { buildServer } from "@/server.js";
import { wsBroadcasterGroupName } from "@/ws/broadcaster.js";
import { apiKey, redisUrl, testConfig } from "../integration/api/shipments.helpers.js";

const prefix = `B013_E2E_${process.pid}_${Date.now()}`;

type JsonMessage = Record<string, unknown>;

function serverPort(server: Awaited<ReturnType<typeof buildServer>>): number {
  const address = server.server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected server to listen on a TCP port");
  }
  return address.port;
}

function waitForOpen(socket: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("error", reject);
  });
}

function waitForJson(socket: WebSocket): Promise<JsonMessage> {
  return new Promise((resolve, reject) => {
    socket.once("message", (data) => {
      try {
        resolve(JSON.parse(data.toString()) as JsonMessage);
      } catch (error) {
        reject(error);
      }
    });
    socket.once("error", reject);
  });
}

function waitForJsonMatching(
  socket: WebSocket,
  predicate: (message: JsonMessage) => boolean
): Promise<JsonMessage> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off("message", onMessage);
      socket.off("error", onError);
      reject(new Error("Timed out waiting for matching WebSocket message"));
    }, 5000);
    const onError = (error: Error): void => {
      clearTimeout(timeout);
      socket.off("message", onMessage);
      reject(error);
    };
    const onMessage = (data: RawData): void => {
      try {
        const parsed = JSON.parse(data.toString()) as JsonMessage;
        if (predicate(parsed)) {
          clearTimeout(timeout);
          socket.off("error", onError);
          resolve(parsed);
        }
      } catch (error) {
        clearTimeout(timeout);
        socket.off("error", onError);
        reject(error);
      }
    };

    socket.on("message", onMessage);
    socket.once("error", onError);
  });
}

function waitForUnexpectedStatus(url: string): Promise<number> {
  const socket = new WebSocket(url);

  return new Promise((resolve, reject) => {
    socket.once("unexpected-response", (_request, response) => {
      resolve(response.statusCode ?? 0);
      socket.terminate();
    });
    socket.once("open", () => {
      socket.close();
      reject(new Error("Expected WebSocket handshake to be rejected"));
    });
    socket.once("error", reject);
  });
}

async function waitForCondition(assertion: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 1000;
  while (Date.now() < deadline) {
    if (await assertion()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Timed out waiting for condition");
}

async function waitForBroadcasterGroup(redisClient: RedisClientType): Promise<void> {
  await waitForCondition(async () => {
    const groups = await redisClient
      .sendCommand(["XINFO", "GROUPS", trackingEventsStreamName])
      .catch(() => []);
    return JSON.stringify(groups).includes(wsBroadcasterGroupName);
  });
}

describe("WebSocket gateway E2E", () => {
  let server: Awaited<ReturnType<typeof buildServer>>;
  let redisClient: RedisClientType;

  beforeEach(async () => {
    redisClient = createClient({ url: redisUrl });
    await redisClient.connect();
    await redisClient
      .sendCommand(["XGROUP", "DESTROY", trackingEventsStreamName, wsBroadcasterGroupName])
      .catch(() => undefined);
    server = await buildServer({
      logger: false,
      config: {
        ...testConfig(),
        websocket: { maxConnections: 1000, heartbeatIntervalMs: 500 }
      }
    });
    await server.listen({ port: 0, host: "127.0.0.1" });
  });

  afterEach(async () => {
    await server.close();
    const keys = await redisClient.keys(`ws:*${prefix}*`);
    if (keys.length > 0) {
      await redisClient.del(keys);
    }
    await redisClient.quit();
  });

  it("authenticates with apiKey query param and acknowledges subscribe/unsubscribe", async () => {
    const port = serverPort(server);
    const trackingNumber = `${prefix}_TRACK_1`;
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws/track?apiKey=${apiKey}`);

    await waitForOpen(socket);
    socket.send(JSON.stringify({ action: "subscribe", tracking_numbers: [trackingNumber] }));
    await expect(waitForJson(socket)).resolves.toEqual({
      type: "ack",
      action: "subscribe",
      tracking_numbers: [trackingNumber]
    });

    await expect(redisClient.sMembers(`ws:tracking:${trackingNumber}`)).resolves.toHaveLength(1);

    socket.send(JSON.stringify({ action: "unsubscribe", tracking_numbers: [trackingNumber] }));
    await expect(waitForJson(socket)).resolves.toEqual({
      type: "ack",
      action: "unsubscribe",
      tracking_numbers: [trackingNumber]
    });

    await expect(redisClient.sMembers(`ws:tracking:${trackingNumber}`)).resolves.toEqual([]);
    socket.close();
  });

  it("rejects missing apiKey during the WebSocket handshake", async () => {
    const port = serverPort(server);

    await expect(waitForUnexpectedStatus(`ws://127.0.0.1:${port}/ws/track`)).resolves.toBe(401);
  });

  it("returns errors for malformed messages and non-subscribed unsubscribe requests", async () => {
    const port = serverPort(server);
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws/track?apiKey=${apiKey}`);

    await waitForOpen(socket);
    socket.send("{");
    await expect(waitForJson(socket)).resolves.toMatchObject({
      type: "error",
      code: "VALIDATION_ERROR",
      message: "WebSocket message must be valid JSON"
    });

    socket.send(JSON.stringify({ action: "unsubscribe", tracking_numbers: [`${prefix}_NEVER_SUBSCRIBED`] }));
    await expect(waitForJson(socket)).resolves.toMatchObject({
      type: "error",
      code: "NOT_SUBSCRIBED"
    });
    socket.close();
  });

  it("cleans Redis subscription maps when the socket disconnects", async () => {
    const port = serverPort(server);
    const trackingNumber = `${prefix}_TRACK_2`;
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws/track?apiKey=${apiKey}`);

    await waitForOpen(socket);
    socket.send(JSON.stringify({ action: "subscribe", tracking_numbers: [trackingNumber] }));
    await waitForJson(socket);
    socket.close();

    await waitForCondition(async () => (await redisClient.sMembers(`ws:tracking:${trackingNumber}`)).length === 0);
  });

  it("pushes Redis Stream tracking events to subscribed WebSocket clients", async () => {
    const port = serverPort(server);
    const trackingNumber = `${prefix}_TRACK_FANOUT`;
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws/track?apiKey=${apiKey}`);
    const payload: TrackingEventStreamPayload = {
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

    await waitForOpen(socket);
    socket.send(JSON.stringify({ action: "subscribe", tracking_numbers: [trackingNumber] }));
    await waitForJson(socket);
    await waitForBroadcasterGroup(redisClient);

    const publishStartedAt = performance.now();
    const messageId = await redisClient.xAdd(trackingEventsStreamName, "*", { payload: JSON.stringify(payload) });

    const deliveredPayload = await waitForJsonMatching(socket, (message) => message.eventId === payload.eventId);
    const deliveryLatencyMs = performance.now() - publishStartedAt;

    expect(deliveredPayload).toEqual(payload);
    expect(deliveryLatencyMs).toBeLessThan(200);

    await redisClient.xDel(trackingEventsStreamName, messageId);
    socket.close();
  }, 10_000);
});
