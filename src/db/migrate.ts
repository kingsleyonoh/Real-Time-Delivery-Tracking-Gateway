import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Pool } from "pg";
import { createDatabasePool } from "./client.js";

const migrationsDirectory = join(process.cwd(), "src", "db", "migrations");
const statementBreak = "--> statement-breakpoint";

export type MigrationRunnerOptions = {
  pool?: Pool;
  migrationsDir?: string;
};

function splitStatements(sql: string): string[] {
  return sql
    .split(statementBreak)
    .map((statement) => statement.trim())
    .filter(Boolean);
}

async function migrationAlreadyApplied(pool: Pool, name: string): Promise<boolean> {
  const result = await pool.query(
    "select 1 from gateway_migrations where name = $1 limit 1",
    [name]
  );
  return (result.rowCount ?? 0) > 0;
}

async function initialSchemaExists(pool: Pool): Promise<boolean> {
  const result = await pool.query(
    "select count(*)::int as count from information_schema.tables where table_schema = 'public' and table_name = any($1::text[])",
    [["shipments", "tracking_events", "carrier_configs"]]
  );
  return result.rows[0]?.count === 3;
}

async function runMigrationFile(pool: Pool, name: string, sql: string): Promise<void> {
  if (name === "0000_initial_tracking_schema.sql" && await initialSchemaExists(pool)) {
    await pool.query("insert into gateway_migrations (name) values ($1) on conflict do nothing", [name]);
    return;
  }

  for (const statement of splitStatements(sql)) {
    await pool.query(statement);
  }
  await pool.query("insert into gateway_migrations (name) values ($1)", [name]);
}

export async function runMigrations(options: MigrationRunnerOptions = {}): Promise<string[]> {
  const pool = options.pool ?? createDatabasePool();
  const ownsPool = options.pool === undefined;
  const migrationsDir = options.migrationsDir ?? migrationsDirectory;

  try {
    await pool.query("create table if not exists gateway_migrations (name text primary key, applied_at timestamp default now())");
    const files = (await readdir(migrationsDir)).filter((file) => file.endsWith(".sql")).sort();
    const applied: string[] = [];

    for (const file of files) {
      if (await migrationAlreadyApplied(pool, file)) {
        continue;
      }
      await runMigrationFile(pool, file, await readFile(join(migrationsDir, file), "utf8"));
      applied.push(file);
    }

    return applied;
  } finally {
    if (ownsPool) {
      await pool.end();
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const applied = await runMigrations();
  console.log(JSON.stringify({ applied }));
}
