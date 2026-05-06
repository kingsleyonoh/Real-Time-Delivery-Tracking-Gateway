import { and, eq, sql } from "drizzle-orm";
import { createClient, type RedisClientType } from "redis";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDatabaseClient, closeDatabaseClient, type DatabaseClient } from "@/db/client.js";
import { shipments, trackingEvents, type Carrier, type ShipmentStatus } from "@/db/schema.js";
import { createEventProcessor, type ProcessTrackingEventInput } from "@/events/processor.js";
import { createRedisStreamPublisher, trackingEventsStreamName } from "@/events/stream.js";

const databaseUrl =
  process.env.DATABASE_URL ?? "postgresql://postgres:postgres@localhost:35432/tracking";
const redisUrl = process.env.REDIS_URL ?? "redis://localhost:26379";
const testPrefix = `B008_${process.pid}_${Date.now()}`;

const silentLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined
};

function eventInput(
  shipmentId: string,
  overrides: Partial<ProcessTrackingEventInput> = {}
): ProcessTrackingEventInput {
  const carrierTimestamp = overrides.carrierTimestamp ?? new Date("2026-05-05T10:30:00.000Z");
  const carrier = overrides.carrier ?? "dhl";
  const trackingNumber = overrides.trackingNumber ?? `${testPrefix}_TRACKING`;
  const carrierStatus = overrides.carrierStatus ?? "TRANSIT";

  return {
    shipmentId,
    trackingNumber,
    carrier,
    carrierStatus,
    normalizedStatus: overrides.normalizedStatus ?? "in_transit",
    description: overrides.description ?? "Processed at facility",
    location: overrides.location ?? "Berlin, DE",
    carrierTimestamp,
    dedupKey:
      overrides.dedupKey ??
      `${carrier}:${trackingNumber}:${carrierStatus}:${carrierTimestamp.toISOString()}`,
    rawPayload: overrides.rawPayload ?? { carrierStatus, source: "integration-test" }
  };
}

describe("event processor integration", () => {
  let databaseClient: DatabaseClient;
  let redisClient: RedisClientType;
  let trackingNumber: string;

  beforeEach(async () => {
    databaseClient = createDatabaseClient({ databaseUrl });
    redisClient = createClient({ url: redisUrl });
    await redisClient.connect();
    await redisClient.del(trackingEventsStreamName);
    trackingNumber = `${testPrefix}_${crypto.randomUUID()}`;
  });

  afterEach(async () => {
    await databaseClient.pool.query(
      `
        delete from tracking_events
        where shipment_id in (
          select id from shipments where tracking_number like $1
        )
      `,
      [`${testPrefix}%`]
    );
    await databaseClient.pool.query("delete from shipments where tracking_number like $1", [
      `${testPrefix}%`
    ]);
    await redisClient.del(trackingEventsStreamName);
    await redisClient.quit();
    await closeDatabaseClient(databaseClient);
  });

  async function insertShipment(
    currentStatus: ShipmentStatus = "registered",
    lastEventAt: Date | null = null,
    carrier: Carrier = "dhl"
  ): Promise<string> {
    const [inserted] = await databaseClient.db
      .insert(shipments)
      .values({
        trackingNumber,
        carrier,
        currentStatus,
        lastEventAt
      })
      .returning({ id: shipments.id });

    if (!inserted) {
      throw new Error("Failed to insert shipment fixture");
    }

    return inserted.id;
  }

  it("persists a new event, advances shipment state, and publishes to Redis", async () => {
    const shipmentId = await insertShipment();
    const publisher = createRedisStreamPublisher({ client: redisClient });
    const processor = createEventProcessor({ db: databaseClient.db, publisher, logger: silentLogger });

    const result = await processor.process(eventInput(shipmentId, { trackingNumber }));

    const [eventRow] = await databaseClient.db
      .select()
      .from(trackingEvents)
      .where(eq(trackingEvents.dedupKey, result.dedupKey ?? ""));
    const [shipmentRow] = await databaseClient.db
      .select()
      .from(shipments)
      .where(eq(shipments.id, shipmentId));
    const streamEntries = await redisClient.xRange(trackingEventsStreamName, "-", "+");
    const streamPayload = JSON.parse(streamEntries[0]?.message.payload ?? "{}") as {
      shipmentId?: string;
      normalizedStatus?: string;
      trackingNumber?: string;
    };

    expect(result).toMatchObject({
      outcome: "processed",
      projectionUpdated: true,
      published: true
    });
    expect(eventRow).toMatchObject({
      shipmentId,
      dedupKey: result.dedupKey,
      normalizedStatus: "in_transit"
    });
    expect(shipmentRow).toMatchObject({
      currentStatus: "in_transit",
      lastEventAt: new Date("2026-05-05T10:30:00.000Z")
    });
    expect(streamPayload).toMatchObject({
      shipmentId,
      normalizedStatus: "in_transit",
      trackingNumber
    });
  });

  it("discards duplicate dedup keys without inserting or publishing again", async () => {
    const shipmentId = await insertShipment();
    const publisher = createRedisStreamPublisher({ client: redisClient });
    const processor = createEventProcessor({ db: databaseClient.db, publisher, logger: silentLogger });
    const input = eventInput(shipmentId, { trackingNumber });

    await processor.process(input);
    const duplicate = await processor.process(input);

    const eventCount = await databaseClient.db
      .select({ count: sql<number>`count(*)::int` })
      .from(trackingEvents)
      .where(eq(trackingEvents.dedupKey, input.dedupKey));
    const streamEntries = await redisClient.xRange(trackingEventsStreamName, "-", "+");

    expect(duplicate).toMatchObject({
      outcome: "duplicate",
      published: false,
      projectionUpdated: false
    });
    expect(eventCount[0]?.count).toBe(1);
    expect(streamEntries).toHaveLength(1);
  });

  it("persists out-of-order events without regressing shipment projection", async () => {
    const shipmentId = await insertShipment("delivered", new Date("2026-05-05T12:00:00.000Z"));
    const publisher = createRedisStreamPublisher({ client: redisClient });
    const processor = createEventProcessor({ db: databaseClient.db, publisher, logger: silentLogger });

    const result = await processor.process(
      eventInput(shipmentId, {
        trackingNumber,
        carrierStatus: "TRANSIT",
        normalizedStatus: "in_transit",
        carrierTimestamp: new Date("2026-05-05T10:30:00.000Z")
      })
    );

    const persistedRows = await databaseClient.db
      .select()
      .from(trackingEvents)
      .where(eq(trackingEvents.dedupKey, result.dedupKey ?? ""));
    const [shipmentRow] = await databaseClient.db
      .select()
      .from(shipments)
      .where(eq(shipments.id, shipmentId));

    expect(result).toMatchObject({
      outcome: "processed",
      projectionUpdated: false,
      published: true
    });
    expect(persistedRows).toHaveLength(1);
    expect(shipmentRow).toMatchObject({
      currentStatus: "delivered",
      lastEventAt: new Date("2026-05-05T12:00:00.000Z")
    });
  });

  it("does not publish to Redis when the database insert fails", async () => {
    const publisher = createRedisStreamPublisher({ client: redisClient });
    const processor = createEventProcessor({ db: databaseClient.db, publisher, logger: silentLogger });

    const result = await processor.process(
      eventInput("00000000-0000-0000-0000-000000000001", { trackingNumber })
    );

    const streamEntries = await redisClient.xRange(trackingEventsStreamName, "-", "+");

    expect(result).toMatchObject({
      outcome: "failed",
      published: false,
      projectionUpdated: false
    });
    expect(streamEntries).toHaveLength(0);
  });

  it("keeps the PostgreSQL event when Redis publishing fails", async () => {
    const shipmentId = await insertShipment();
    const failingPublisher = {
      publish: async () => {
        throw new Error("redis unavailable");
      }
    };
    const processor = createEventProcessor({
      db: databaseClient.db,
      publisher: failingPublisher,
      logger: silentLogger
    });
    const input = eventInput(shipmentId, { trackingNumber });

    const result = await processor.process(input);

    const persistedRows = await databaseClient.db
      .select()
      .from(trackingEvents)
      .where(and(eq(trackingEvents.shipmentId, shipmentId), eq(trackingEvents.dedupKey, input.dedupKey)));

    expect(result).toMatchObject({
      outcome: "processed",
      projectionUpdated: true,
      published: false
    });
    expect(persistedRows).toHaveLength(1);
  });
});
