import { readFile } from "node:fs/promises";
import path from "node:path";
import { Client } from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDatabaseUrl } from "@/config/database-url.js";

type ColumnRow = {
  column_name: string;
  data_type: string;
  is_nullable: "YES" | "NO";
  column_default: string | null;
};

type ConstraintColumnRow = {
  constraint_name: string;
  column_name: string;
  constraint_type: string;
};

const migrationsDir = path.join(process.cwd(), "src", "db", "migrations");
const databaseName = `batch_003_${process.pid}_${Date.now()}`;
const tableSchema = "public";

function quoteIdentifier(identifier: string): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(identifier)) {
    throw new Error(`Unsafe SQL identifier: ${identifier}`);
  }

  return `"${identifier}"`;
}

async function readInitialMigration(): Promise<string> {
  const migrationPath = path.join(migrationsDir, "0000_initial_tracking_schema.sql");

  return readFile(migrationPath, "utf8");
}

function databaseUrlFor(database: string): string {
  const url = new URL(getDatabaseUrl());
  url.pathname = `/${database}`;

  return url.toString();
}

function migrationStatements(sql: string): string[] {
  return sql
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
}

describe("initial tracking schema migration", () => {
  let adminClient: Client;
  let client: Client;

  beforeEach(async () => {
    adminClient = new Client({
      connectionString: databaseUrlFor("postgres"),
      connectionTimeoutMillis: 2_000
    });
    await adminClient.connect();
    await adminClient.query(`drop database if exists ${quoteIdentifier(databaseName)}`);
    await adminClient.query(`create database ${quoteIdentifier(databaseName)}`);

    client = new Client({
      connectionString: databaseUrlFor(databaseName),
      connectionTimeoutMillis: 2_000
    });
    await client.connect();

    for (const statement of migrationStatements(await readInitialMigration())) {
      await client.query(statement);
    }
  });

  afterEach(async () => {
    await client.end();
    await adminClient.query(
      `
        select pg_terminate_backend(pid)
        from pg_stat_activity
        where datname = $1 and pid <> pg_backend_pid()
      `,
      [databaseName]
    );
    await adminClient.query(`drop database if exists ${quoteIdentifier(databaseName)}`);
    await adminClient.end();
  });

  it("creates shipments with UUID primary key, JSONB fields, timestamps, uniqueness, and indexes", async () => {
    const columns = await client.query<ColumnRow>(
      `
        select column_name, data_type, is_nullable, column_default
        from information_schema.columns
        where table_schema = $1 and table_name = 'shipments'
        order by ordinal_position
      `,
      [tableSchema]
    );
    const constraints = await client.query<ConstraintColumnRow>(
      `
        select tc.constraint_name, kcu.column_name, tc.constraint_type
        from information_schema.table_constraints tc
        join information_schema.key_column_usage kcu
          on tc.constraint_name = kcu.constraint_name
          and tc.table_schema = kcu.table_schema
        where tc.table_schema = $1 and tc.table_name = 'shipments'
        order by tc.constraint_name, kcu.ordinal_position
      `,
      [tableSchema]
    );
    const indexes = await client.query<{ indexname: string }>(
      "select indexname from pg_indexes where schemaname = $1 and tablename = 'shipments'",
      [tableSchema]
    );

    expect(columns.rows.map((row) => [row.column_name, row.data_type])).toEqual([
      ["id", "uuid"],
      ["tracking_number", "text"],
      ["carrier", "text"],
      ["current_status", "text"],
      ["origin", "jsonb"],
      ["destination", "jsonb"],
      ["estimated_delivery", "timestamp without time zone"],
      ["last_event_at", "timestamp without time zone"],
      ["metadata", "jsonb"],
      ["created_at", "timestamp without time zone"],
      ["updated_at", "timestamp without time zone"],
      ["deleted_at", "timestamp without time zone"]
    ]);
    expect(columns.rows.find((row) => row.column_name === "id")?.column_default).toContain(
      "gen_random_uuid()"
    );
    expect(columns.rows.find((row) => row.column_name === "metadata")?.column_default).toBe(
      "'{}'::jsonb"
    );
    expect(constraints.rows).toEqual(
      expect.arrayContaining([
        {
          constraint_name: "shipments_pkey",
          column_name: "id",
          constraint_type: "PRIMARY KEY"
        },
        {
          constraint_name: "shipments_tracking_number_carrier_unique",
          column_name: "tracking_number",
          constraint_type: "UNIQUE"
        },
        {
          constraint_name: "shipments_tracking_number_carrier_unique",
          column_name: "carrier",
          constraint_type: "UNIQUE"
        }
      ])
    );
    expect(indexes.rows.map((row) => row.indexname)).toEqual(
      expect.arrayContaining(["shipments_carrier_idx", "shipments_current_status_idx"])
    );
  });

  it("rejects duplicate tracking numbers for the same carrier", async () => {
    await client.query(
      `
        insert into shipments (tracking_number, carrier, current_status)
        values ('DHL123456789', 'dhl', 'registered')
      `
    );

    await expect(
      client.query(
        `
          insert into shipments (tracking_number, carrier, current_status)
          values ('DHL123456789', 'dhl', 'registered')
        `
      )
    ).rejects.toMatchObject({ code: "23505" });
  });

  it("creates tracking_events with FK, dedup uniqueness, JSONB payload, and event indexes", async () => {
    const columns = await client.query<ColumnRow>(
      `
        select column_name, data_type, is_nullable
        from information_schema.columns
        where table_schema = $1 and table_name = 'tracking_events'
        order by ordinal_position
      `,
      [tableSchema]
    );
    const constraints = await client.query<ConstraintColumnRow>(
      `
        select tc.constraint_name, kcu.column_name, tc.constraint_type
        from information_schema.table_constraints tc
        join information_schema.key_column_usage kcu
          on tc.constraint_name = kcu.constraint_name
          and tc.table_schema = kcu.table_schema
        where tc.table_schema = $1 and tc.table_name = 'tracking_events'
        order by tc.constraint_name, kcu.ordinal_position
      `,
      [tableSchema]
    );
    const indexes = await client.query<{ indexname: string }>(
      "select indexname from pg_indexes where schemaname = $1 and tablename = 'tracking_events'",
      [tableSchema]
    );

    expect(columns.rows.map((row) => [row.column_name, row.data_type])).toEqual([
      ["id", "uuid"],
      ["shipment_id", "uuid"],
      ["dedup_key", "text"],
      ["carrier", "text"],
      ["carrier_status", "text"],
      ["normalized_status", "text"],
      ["location", "text"],
      ["description", "text"],
      ["carrier_timestamp", "timestamp without time zone"],
      ["received_at", "timestamp without time zone"],
      ["raw_payload", "jsonb"]
    ]);
    expect(constraints.rows).toEqual(
      expect.arrayContaining([
        {
          constraint_name: "tracking_events_pkey",
          column_name: "id",
          constraint_type: "PRIMARY KEY"
        },
        {
          constraint_name: "tracking_events_dedup_key_unique",
          column_name: "dedup_key",
          constraint_type: "UNIQUE"
        },
        {
          constraint_name: "tracking_events_shipment_id_shipments_id_fk",
          column_name: "shipment_id",
          constraint_type: "FOREIGN KEY"
        }
      ])
    );
    expect(indexes.rows.map((row) => row.indexname)).toEqual(
      expect.arrayContaining([
        "tracking_events_shipment_id_idx",
        "tracking_events_dedup_key_idx",
        "tracking_events_carrier_timestamp_idx"
      ])
    );
  });

  it("rejects tracking events for unknown shipments", async () => {
    await expect(
      client.query(
        `
          insert into tracking_events (
            shipment_id,
            dedup_key,
            carrier,
            carrier_status,
            normalized_status,
            carrier_timestamp,
            raw_payload
          )
          values (
            '00000000-0000-0000-0000-000000000001',
            'dhl:DHL123:TRANSIT:2026-05-05T10:00:00.000Z',
            'dhl',
            'TRANSIT',
            'in_transit',
            '2026-05-05T10:00:00.000Z',
            '{"status":"TRANSIT"}'::jsonb
          )
        `
      )
    ).rejects.toMatchObject({ code: "23503" });
  });

  it("creates carrier_configs with carrier uniqueness and polling defaults", async () => {
    const columns = await client.query<ColumnRow>(
      `
        select column_name, data_type, column_default
        from information_schema.columns
        where table_schema = $1 and table_name = 'carrier_configs'
        order by ordinal_position
      `,
      [tableSchema]
    );
    const constraints = await client.query<ConstraintColumnRow>(
      `
        select tc.constraint_name, kcu.column_name, tc.constraint_type
        from information_schema.table_constraints tc
        join information_schema.key_column_usage kcu
          on tc.constraint_name = kcu.constraint_name
          and tc.table_schema = kcu.table_schema
        where tc.table_schema = $1 and tc.table_name = 'carrier_configs'
        order by tc.constraint_name, kcu.ordinal_position
      `,
      [tableSchema]
    );

    expect(columns.rows.map((row) => [row.column_name, row.data_type])).toEqual([
      ["id", "uuid"],
      ["carrier", "text"],
      ["poll_interval_ms", "integer"],
      ["max_retries", "integer"],
      ["backoff_base_ms", "integer"],
      ["enabled", "boolean"],
      ["api_base_url", "text"],
      ["created_at", "timestamp without time zone"],
      ["updated_at", "timestamp without time zone"]
    ]);
    expect(columns.rows.find((row) => row.column_name === "poll_interval_ms")?.column_default).toBe(
      "60000"
    );
    expect(columns.rows.find((row) => row.column_name === "max_retries")?.column_default).toBe("3");
    expect(columns.rows.find((row) => row.column_name === "backoff_base_ms")?.column_default).toBe(
      "1000"
    );
    expect(columns.rows.find((row) => row.column_name === "enabled")?.column_default).toBe("true");
    expect(constraints.rows).toEqual(
      expect.arrayContaining([
        {
          constraint_name: "carrier_configs_pkey",
          column_name: "id",
          constraint_type: "PRIMARY KEY"
        },
        {
          constraint_name: "carrier_configs_carrier_unique",
          column_name: "carrier",
          constraint_type: "UNIQUE"
        }
      ])
    );
  });
});
