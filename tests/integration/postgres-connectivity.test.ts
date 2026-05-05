import { Client } from "pg";
import { afterEach, describe, expect, it } from "vitest";
import { getDatabaseUrl } from "@/config/database-url.js";

describe("PostgreSQL local infrastructure", () => {
  let client: Client | undefined;

  afterEach(async () => {
    if (client) {
      await client.end();
      client = undefined;
    }
  });

  it("connects to PostgreSQL using DATABASE_URL or the local Docker default", async () => {
    client = new Client({
      connectionString: getDatabaseUrl(),
      connectionTimeoutMillis: 2_000
    });

    await client.connect();
    const result = await client.query<{ ok: number }>("select 1 as ok");

    expect(result.rows).toEqual([{ ok: 1 }]);
  });
});
