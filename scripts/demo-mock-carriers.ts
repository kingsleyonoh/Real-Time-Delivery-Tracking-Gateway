import { createClient, type RedisClientType } from "redis";
import WebSocket, { type RawData } from "ws";
import { buildServer } from "@/server.js";
import { loadConfig } from "@/config.js";
import { closeDatabaseClient, createDatabaseClient, type DatabaseClient } from "@/db/client.js";
import { runMigrations } from "@/db/migrate.js";
import { shipments, trackingEvents, type Carrier } from "@/db/schema.js";
import { createRedisStreamPublisher, type TrackingEventPublisher } from "@/events/stream.js";
import { createEventProcessor } from "@/events/processor.js";
import { wsBroadcasterGroupName } from "@/ws/broadcaster.js";
import { and, eq, inArray, sql } from "drizzle-orm";

const apiKey = process.env.DEMO_API_KEY ?? "dev-key-1";
const prefix = `MOCKDEMO${Date.now()}`;
const demoShipments = [
  { carrier: "dhl" as const, trackingNumber: `${prefix}DHL123456`, carrierStatus: "TRANSIT" },
  { carrier: "dpd" as const, trackingNumber: "05123456789123", carrierStatus: "IN_TRANSIT" },
  { carrier: "gls" as const, trackingNumber: "Z12345678901", carrierStatus: "INDELIVERY" }
];

type JsonMessage = Record<string, unknown>;

function waitForOpen(socket: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("error", reject);
  });
}

function waitForJson(socket: WebSocket): Promise<JsonMessage> {
  return new Promise((resolve, reject) => {
    socket.once("message", (data: RawData) => {
      try {
        resolve(JSON.parse(data.toString()) as JsonMessage);
      } catch (error) {
        reject(error);
      }
    });
    socket.once("error", reject);
  });
}

function waitForEvent(socket: WebSocket, trackingNumber: string): Promise<JsonMessage> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off("message", onMessage);
      reject(new Error(`Timed out waiting for WebSocket event for ${trackingNumber}`));
    }, 5000);
    const onMessage = (data: RawData): void => {
      const parsed = JSON.parse(data.toString()) as JsonMessage;
      if (parsed.trackingNumber === trackingNumber) {
        clearTimeout(timeout);
        resolve(parsed);
      }
    };
    socket.on("message", onMessage);
    socket.once("error", reject);
  });
}

async function waitForBroadcaster(redisClient: RedisClientType): Promise<void> {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    const groups = await redisClient
      .sendCommand(["XINFO", "GROUPS", "tracking:events"])
      .catch(() => []);
    if (JSON.stringify(groups).includes(wsBroadcasterGroupName)) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("WebSocket broadcaster did not create its Redis consumer group");
}

function mockEvent(input: typeof demoShipments[number], shipmentId: string) {
  const carrierTimestamp = new Date("2026-05-06T12:00:00.000Z");
  return {
    shipmentId,
    carrier: input.carrier,
    trackingNumber: input.trackingNumber,
    carrierStatus: input.carrierStatus,
    normalizedStatus: "in_transit",
    description: `Mock ${input.carrier.toUpperCase()} parcel is moving`,
    location: "Mock Hub",
    carrierTimestamp,
    dedupKey: `${input.carrier}:${input.trackingNumber}:${input.carrierStatus}:${carrierTimestamp.toISOString()}`
  };
}

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      "x-api-key": apiKey,
      "content-type": "application/json",
      ...init.headers
    }
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`${init.method ?? "GET"} ${url} failed: ${response.status} ${body}`);
  }
  return JSON.parse(body) as T;
}

async function cleanup(databaseClient: DatabaseClient): Promise<void> {
  const trackingNumbers = demoShipments.map((shipment) => shipment.trackingNumber);
  const rows = await databaseClient.db
    .select({ id: shipments.id })
    .from(shipments)
    .where(inArray(shipments.trackingNumber, trackingNumbers));
  const ids = rows.map((row) => row.id);

  if (ids.length > 0) {
    await databaseClient.db.delete(trackingEvents).where(inArray(trackingEvents.shipmentId, ids));
    await databaseClient.db.delete(shipments).where(inArray(shipments.id, ids));
  }
}

async function main(): Promise<void> {
  await runMigrations();
  const config = loadConfig();
  const databaseClient = createDatabaseClient({ databaseUrl: config.database.url });
  const redisClient = createClient({ url: config.redis.url });
  await redisClient.connect();
  await redisClient.sendCommand(["XGROUP", "DESTROY", "tracking:events", wsBroadcasterGroupName]).catch(() => undefined);
  await cleanup(databaseClient);

  const server = await buildServer({
    config: { ...config, server: { ...config.server, port: 0, apiKeys: [apiKey] } },
    databaseClient,
    logger: false,
    rateLimit: false
  });
  await server.listen({ port: 0, host: "127.0.0.1" });

  try {
    const address = server.server.address();
    if (!address || typeof address === "string") {
      throw new Error("Server did not bind a TCP port");
    }
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const wsUrl = `ws://127.0.0.1:${address.port}/ws/track?apiKey=${apiKey}`;
    const socket = new WebSocket(wsUrl);
    await waitForOpen(socket);
    socket.send(JSON.stringify({
      action: "subscribe",
      tracking_numbers: demoShipments.map((shipment) => shipment.trackingNumber)
    }));
    await waitForJson(socket);
    await waitForBroadcaster(redisClient);

    for (const shipment of demoShipments) {
      await requestJson(`${baseUrl}/api/shipments`, {
        method: "POST",
        body: JSON.stringify({
          tracking_number: shipment.trackingNumber,
          carrier: shipment.carrier,
          metadata: { source: "mock-demo" }
        })
      });
    }

    const publisher = createRedisStreamPublisher({ redisUrl: config.redis.url });
    const processor = createEventProcessor({
      db: databaseClient.db,
      publisher
    });

    const registeredRows = await databaseClient.db
      .select({ id: shipments.id, trackingNumber: shipments.trackingNumber })
      .from(shipments)
      .where(inArray(shipments.trackingNumber, demoShipments.map((shipment) => shipment.trackingNumber)));
    const shipmentIds = new Map(registeredRows.map((row) => [row.trackingNumber, row.id]));

    const delivered = [];
    for (const shipment of demoShipments) {
      const shipmentId = shipmentIds.get(shipment.trackingNumber);
      if (!shipmentId) {
        throw new Error(`Registered shipment missing from database: ${shipment.trackingNumber}`);
      }
      const startedAt = performance.now();
      await processor.process(mockEvent(shipment, shipmentId));
      const event = await waitForEvent(socket, shipment.trackingNumber);
      delivered.push({
        trackingNumber: shipment.trackingNumber,
        carrier: shipment.carrier,
        websocketLatencyMs: Math.round(performance.now() - startedAt),
        status: event.normalizedStatus
      });
    }

    for (const shipment of demoShipments) {
      const shipmentId = shipmentIds.get(shipment.trackingNumber);
      if (shipmentId) {
        await processor.process(mockEvent(shipment, shipmentId));
      }
    }

    const [eventCount] = await databaseClient.db
      .select({ count: sql<number>`count(*)::int` })
      .from(trackingEvents)
      .innerJoin(shipments, eq(trackingEvents.shipmentId, shipments.id))
      .where(and(inArray(shipments.trackingNumber, demoShipments.map((shipment) => shipment.trackingNumber))));

    const list = await requestJson<{ shipments: Array<{ current_status: string }> }>(
      `${baseUrl}/api/shipments?status=in_transit`
    );

    socket.close();
    await (publisher as TrackingEventPublisher).close();

    console.log(JSON.stringify({
      status: "ok",
      shipmentsRegistered: demoShipments.length,
      websocketEventsReceived: delivered.length,
      persistedEventsAfterDuplicatePoll: eventCount?.count ?? 0,
      inTransitShipmentsVisibleViaRest: list.shipments.length,
      delivered
    }, null, 2));
  } finally {
    await server.close();
    await cleanup(databaseClient);
    await redisClient.del("tracking:events").catch(() => undefined);
    await redisClient.quit();
    await closeDatabaseClient(databaseClient);
  }
}

await main();
