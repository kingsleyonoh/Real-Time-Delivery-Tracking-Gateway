import { describe, expect, it } from "vitest";
import { getDatabaseUrl } from "@/config/database-url.js";

describe("database URL configuration", () => {
  it("uses DATABASE_URL when provided", () => {
    const databaseUrl = [
      "postgresql",
      "://",
      "app",
      ":",
      "example",
      "@",
      "db.internal",
      ":5432",
      "/tracking"
    ].join("");

    expect(getDatabaseUrl({ DATABASE_URL: databaseUrl })).toBe(databaseUrl);
  });

  it("builds a local PostgreSQL URL from POSTGRES_HOST_PORT", () => {
    const databaseUrl = new URL(getDatabaseUrl({ POSTGRES_HOST_PORT: "35432" }));

    expect(databaseUrl.protocol).toBe("postgresql:");
    expect(databaseUrl.username).toBe("postgres");
    expect(databaseUrl.password).toBe("postgres");
    expect(databaseUrl.hostname).toBe("localhost");
    expect(databaseUrl.port).toBe("35432");
    expect(databaseUrl.pathname).toBe("/tracking");
  });

  it("rejects invalid DATABASE_URL values", () => {
    expect(() => getDatabaseUrl({ DATABASE_URL: "not-a-postgres-url" })).toThrow(
      "DATABASE_URL must be a valid postgresql:// or postgres:// URL"
    );
  });
});
