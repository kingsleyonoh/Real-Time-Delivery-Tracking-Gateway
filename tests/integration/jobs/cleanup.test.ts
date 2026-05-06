import { inArray } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { archiveStaleShipments } from "@/jobs/cleanup.js";
import { closeDatabaseClient, createDatabaseClient, type DatabaseClient } from "@/db/client.js";
import { shipments, trackingEvents } from "@/db/schema.js";

const databaseUrl =
  process.env.DATABASE_URL ?? "postgresql://postgres:postgres@localhost:35432/tracking";
const testPrefix = `B015_CLEANUP_${process.pid}_${Date.now()}`;

describe("stale shipment cleanup job", () => {
  let databaseClient: DatabaseClient;

  beforeEach(() => {
    databaseClient = createDatabaseClient({ databaseUrl });
  });

  afterEach(async () => {
    await databaseClient.pool.query(
      "delete from tracking_events where shipment_id in (select id from shipments where tracking_number like $1)",
      [`${testPrefix}%`]
    );
    await databaseClient.db
      .delete(shipments)
      .where(inArray(shipments.trackingNumber, [
        `${testPrefix}_OLD_DELIVERED`,
        `${testPrefix}_OLD_RETURNED`,
        `${testPrefix}_RECENT_DELIVERED`,
        `${testPrefix}_OLD_ACTIVE`,
        `${testPrefix}_ALREADY_DELETED`
      ]));
    await closeDatabaseClient(databaseClient);
  });

  it("archives delivered and returned shipments whose last terminal event is 30 days old", async () => {
    const now = new Date("2026-05-06T12:00:00.000Z");
    const oldTerminal = new Date("2026-04-05T12:00:00.000Z");
    const recentTerminal = new Date("2026-04-20T12:00:00.000Z");
    const alreadyDeletedAt = new Date("2026-04-10T12:00:00.000Z");
    const inserted = await databaseClient.db
      .insert(shipments)
      .values([
        {
          trackingNumber: `${testPrefix}_OLD_DELIVERED`,
          carrier: "dhl",
          currentStatus: "delivered",
          lastEventAt: oldTerminal
        },
        {
          trackingNumber: `${testPrefix}_OLD_RETURNED`,
          carrier: "dpd",
          currentStatus: "returned",
          lastEventAt: oldTerminal
        },
        {
          trackingNumber: `${testPrefix}_RECENT_DELIVERED`,
          carrier: "gls",
          currentStatus: "delivered",
          lastEventAt: recentTerminal
        },
        {
          trackingNumber: `${testPrefix}_OLD_ACTIVE`,
          carrier: "dhl",
          currentStatus: "in_transit",
          lastEventAt: oldTerminal
        },
        {
          trackingNumber: `${testPrefix}_ALREADY_DELETED`,
          carrier: "dhl",
          currentStatus: "delivered",
          lastEventAt: oldTerminal,
          deletedAt: alreadyDeletedAt
        }
      ])
      .returning({ id: shipments.id, trackingNumber: shipments.trackingNumber });
    const archivedShipment = inserted.find(
      (shipment) => shipment.trackingNumber === `${testPrefix}_OLD_DELIVERED`
    );

    if (!archivedShipment) {
      throw new Error("Missing archived shipment fixture");
    }

    await databaseClient.db.insert(trackingEvents).values({
      shipmentId: archivedShipment.id,
      dedupKey: `${testPrefix}:dedup`,
      carrier: "dhl",
      carrierStatus: "DELIVERED",
      normalizedStatus: "delivered",
      carrierTimestamp: oldTerminal,
      rawPayload: { fixture: true }
    });

    const result = await archiveStaleShipments(databaseClient.db, {
      staleShipmentDays: 30,
      now
    });
    const rows = await databaseClient.db
      .select({
        trackingNumber: shipments.trackingNumber,
        deletedAt: shipments.deletedAt
      })
      .from(shipments)
      .where(inArray(shipments.trackingNumber, inserted.map((row) => row.trackingNumber)));
    const eventRows = await databaseClient.db.select().from(trackingEvents);

    expect(result.archivedCount).toBe(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          trackingNumber: `${testPrefix}_OLD_DELIVERED`,
          deletedAt: now
        }),
        expect.objectContaining({
          trackingNumber: `${testPrefix}_OLD_RETURNED`,
          deletedAt: now
        }),
        expect.objectContaining({
          trackingNumber: `${testPrefix}_RECENT_DELIVERED`,
          deletedAt: null
        }),
        expect.objectContaining({
          trackingNumber: `${testPrefix}_OLD_ACTIVE`,
          deletedAt: null
        }),
        expect.objectContaining({
          trackingNumber: `${testPrefix}_ALREADY_DELETED`,
          deletedAt: alreadyDeletedAt
        })
      ])
    );
    expect(eventRows).toEqual(
      expect.arrayContaining([expect.objectContaining({ dedupKey: `${testPrefix}:dedup` })])
    );
  });
});
