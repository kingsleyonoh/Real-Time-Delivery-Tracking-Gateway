import { eq } from "drizzle-orm";
import { Client } from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDatabaseClient, createDatabaseClient, type DatabaseClient } from "@/db/client.js";
import { runMigrations } from "@/db/migrate.js";
import { carrierConfigs, shipments } from "@/db/schema.js";
import { loadEnabledCarrierPollingConfigs, queryActiveShipmentsForCarrier } from "@/polling/engine.js";

const defaultDatabaseUrl =
  process.env.DATABASE_URL ?? "postgresql://postgres:postgres@localhost:35432/tracking";
const testDbName = `b010_polling_${process.pid}_${Date.now()}`;
const testPrefix = `B010_${process.pid}_${Date.now()}`;

function databaseUrlFor(name: string): string {
  const url = new URL(defaultDatabaseUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

function quoteIdentifier(identifier: string): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(identifier)) {
    throw new Error(`Unsafe SQL identifier: ${identifier}`);
  }
  return `"${identifier}"`;
}

describe("polling engine database queries", () => {
  let adminClient: Client;
  let databaseClient: DatabaseClient;

  beforeEach(async () => {
    adminClient = new Client({ connectionString: databaseUrlFor("postgres") });
    await adminClient.connect();
    await adminClient.query(`drop database if exists ${quoteIdentifier(testDbName)}`);
    await adminClient.query(`create database ${quoteIdentifier(testDbName)}`);

    databaseClient = createDatabaseClient({ databaseUrl: databaseUrlFor(testDbName) });
    await runMigrations({ pool: databaseClient.pool });
  });

  afterEach(async () => {
    await closeDatabaseClient(databaseClient);
    await adminClient.query(
      "select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()",
      [testDbName]
    );
    await adminClient.query(`drop database if exists ${quoteIdentifier(testDbName)}`);
    await adminClient.end();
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
