import { eq, inArray } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDatabaseClient, createDatabaseClient, type DatabaseClient } from "@/db/client.js";
import { carrierConfigs, shipments } from "@/db/schema.js";
import { loadEnabledCarrierPollingConfigs, queryActiveShipmentsForCarrier } from "@/polling/engine.js";

const databaseUrl =
  process.env.DATABASE_URL ?? "postgresql://postgres:postgres@localhost:35432/tracking";
const testPrefix = `B010_${process.pid}_${Date.now()}`;

describe("polling engine database queries", () => {
  let databaseClient: DatabaseClient;

  beforeEach(() => {
    databaseClient = createDatabaseClient({ databaseUrl });
  });

  afterEach(async () => {
    await databaseClient.db
      .delete(shipments)
      .where(inArray(shipments.trackingNumber, [
        `${testPrefix}_ACTIVE_DHL`,
        `${testPrefix}_DELIVERED_DHL`,
        `${testPrefix}_RETURNED_DHL`,
        `${testPrefix}_DELETED_DHL`,
        `${testPrefix}_ACTIVE_DPD`
      ]));
    await databaseClient.db
      .delete(carrierConfigs)
      .where(inArray(carrierConfigs.apiBaseUrl, [
        "https://b010-dhl.example.test",
        "https://b010-dpd.example.test"
      ]));
    await closeDatabaseClient(databaseClient);
  });

  it("loads only enabled carrier configs ordered by carrier", async () => {
    await databaseClient.db.insert(carrierConfigs).values([
      {
        carrier: "dhl",
        pollIntervalMs: 11_000,
        maxRetries: 4,
        backoffBaseMs: 500,
        enabled: true,
        apiBaseUrl: "https://b010-dhl.example.test"
      },
      {
        carrier: "dpd",
        pollIntervalMs: 22_000,
        maxRetries: 2,
        backoffBaseMs: 250,
        enabled: false,
        apiBaseUrl: "https://b010-dpd.example.test"
      }
    ]);

    await expect(loadEnabledCarrierPollingConfigs(databaseClient.db)).resolves.toEqual([
      {
        carrier: "dhl",
        pollIntervalMs: 11_000,
        maxRetries: 4,
        backoffBaseMs: 500,
        apiBaseUrl: "https://b010-dhl.example.test"
      }
    ]);
  });

  it("queries active non-deleted shipments for one carrier only", async () => {
    await databaseClient.db.insert(shipments).values([
      {
        trackingNumber: `${testPrefix}_ACTIVE_DHL`,
        carrier: "dhl",
        currentStatus: "in_transit"
      },
      {
        trackingNumber: `${testPrefix}_DELIVERED_DHL`,
        carrier: "dhl",
        currentStatus: "delivered"
      },
      {
        trackingNumber: `${testPrefix}_RETURNED_DHL`,
        carrier: "dhl",
        currentStatus: "returned"
      },
      {
        trackingNumber: `${testPrefix}_DELETED_DHL`,
        carrier: "dhl",
        currentStatus: "registered",
        deletedAt: new Date("2026-05-06T12:00:00.000Z")
      },
      {
        trackingNumber: `${testPrefix}_ACTIVE_DPD`,
        carrier: "dpd",
        currentStatus: "registered"
      }
    ]);

    const active = await queryActiveShipmentsForCarrier(databaseClient.db, "dhl");

    expect(active).toEqual([
      expect.objectContaining({
        trackingNumber: `${testPrefix}_ACTIVE_DHL`
      })
    ]);
    await expect(
      databaseClient.db
        .select({ trackingNumber: shipments.trackingNumber })
        .from(shipments)
        .where(eq(shipments.trackingNumber, `${testPrefix}_ACTIVE_DPD`))
    ).resolves.toHaveLength(1);
  });
});
