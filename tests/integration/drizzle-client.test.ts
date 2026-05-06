import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { getDatabaseUrl } from "@/config/database-url.js";
import { closeDatabaseClient, createDatabaseClient } from "@/db/client.js";

describe("Drizzle PostgreSQL client", () => {
  let client: ReturnType<typeof createDatabaseClient> | undefined;

  afterEach(async () => {
    if (client) {
      await closeDatabaseClient(client);
      client = undefined;
    }
  });

  it("executes a real query against PostgreSQL", async () => {
    client = createDatabaseClient({ databaseUrl: getDatabaseUrl() });

    const result = await client.db.execute<{ ok: number }>(sql`select 1::int as ok`);

    expect(result.rows).toEqual([{ ok: 1 }]);
  });
});
