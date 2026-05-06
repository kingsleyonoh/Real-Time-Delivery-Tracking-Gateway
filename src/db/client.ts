import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool, type PoolConfig } from "pg";
import { getDatabaseUrl } from "@/config/database-url.js";
import * as schema from "./schema.js";

export type Database = NodePgDatabase<typeof schema>;

export type DatabaseClient = {
  db: Database;
  pool: Pool;
};

export type CreateDatabaseClientOptions = {
  databaseUrl?: string;
  poolConfig?: Omit<PoolConfig, "connectionString">;
};

let defaultClient: DatabaseClient | undefined;

export function createDatabasePool(options: CreateDatabaseClientOptions = {}): Pool {
  return new Pool({
    connectionString: options.databaseUrl ?? getDatabaseUrl(),
    ...options.poolConfig
  });
}

export function createDatabaseClient(options: CreateDatabaseClientOptions = {}): DatabaseClient {
  const pool = createDatabasePool(options);

  return {
    db: drizzle(pool, { schema }),
    pool
  };
}

export function getDatabaseClient(): DatabaseClient {
  defaultClient ??= createDatabaseClient();

  return defaultClient;
}

export async function closeDatabaseClient(client: DatabaseClient): Promise<void> {
  await client.pool.end();

  if (client === defaultClient) {
    defaultClient = undefined;
  }
}
