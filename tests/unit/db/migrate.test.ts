import { mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it, vi } from "vitest";
import { runMigrations } from "@/db/migrate.js";

describe("runtime migration runner", () => {
  it("applies SQL migration files once in sorted order", async () => {
    const migrationsDir = await mkdtemp(join(tmpdir(), "gateway-migrations-"));
    await writeFile(join(migrationsDir, "0001_second.sql"), "select 2;");
    await writeFile(join(migrationsDir, "0000_first.sql"), "select 1;--> statement-breakpoint\nselect 1 + 1;");
    const appliedNames = new Set<string>();
    const executed: string[] = [];
    const pool = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        executed.push(sql);
        if (sql.startsWith("select 1 from gateway_migrations")) {
          return { rowCount: appliedNames.has(String(params?.[0])) ? 1 : 0, rows: [] };
        }
        if (sql.startsWith("insert into gateway_migrations")) {
          appliedNames.add(String(params?.[0]));
        }
        return { rowCount: 0, rows: [{ count: 0 }] };
      })
    };

    const applied = await runMigrations({ pool: pool as never, migrationsDir });

    expect(applied).toEqual(["0000_first.sql", "0001_second.sql"]);
    expect(executed).toEqual(expect.arrayContaining(["select 1;", "select 1 + 1;", "select 2;"]));
  });
});
