import { createClient, type RedisClientType } from "redis";
import WebSocket from "ws";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildServer } from "@/server.js";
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

describe("WebSocket gateway E2E", () => {
  let server: Awaited<ReturnType<typeof buildServer>>;
  let redisClient: RedisClientType;

  beforeEach(async () => {
    redisClient = createClient({ url: redisUrl });
    await redisClient.connect();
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
});
