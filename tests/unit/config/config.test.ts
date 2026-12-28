import { describe, expect, it } from "vitest";
import { loadConfig } from "@/config.js";
import { ValidationError } from "@/lib/errors.js";

const requiredEnv = {
  API_KEYS: "dev-key-1,dev-key-2",
  DATABASE_URL: [
    "postgresql",
    "://",
    "postgres",
    ":",
    "local-password",
    "@",
    "localhost",
    ":5432",
    "/tracking"
  ].join(""),
  DHL_API_KEY: "dhl-dev-key"
};

describe("environment config loader", () => {
  it("loads PRD Section 14 defaults and parses typed values", () => {
    const config = loadConfig({
      ...requiredEnv,
      PORT: "4000",
      POLL_BATCH_SIZE: "25",
      WS_MAX_CONNECTIONS: "1500",
      DEMO_MODE: "true",
      LOG_LEVEL: "debug"
    });

    expect(config.server).toEqual({
      port: 4000,
      host: "0.0.0.0",
      nodeEnv: "development",
      apiKeys: ["dev-key-1", "dev-key-2"],
      demoMode: true
    });
    expect(config.database.url).toBe(requiredEnv.DATABASE_URL);
    expect(config.redis.url).toBe("redis://localhost:6379");
    expect(config.carriers.dhl.apiKey).toBe("dhl-dev-key");
    expect(config.carriers.dpd.apiBaseUrl).toBe("https://tracking.dpd.de/rest/plc/en_US");
    expect(config.polling).toEqual({ enabled: false, batchSize: 25 });
    expect(config.websocket.maxConnections).toBe(1500);
    expect(config.logging.level).toBe("debug");
  });

  it("allows omitting DHL_API_KEY when polling is disabled by default", () => {
    const config = loadConfig({
      API_KEYS: requiredEnv.API_KEYS,
      DATABASE_URL: requiredEnv.DATABASE_URL
    });

    expect(config.polling.enabled).toBe(false);
    expect(config.carriers.dhl.apiKey).toBe("");
  });

  it("fails fast with a validation error listing missing required env vars", () => {
    expect(() => loadConfig({})).toThrow(ValidationError);

    try {
      loadConfig({});
      throw new Error("Expected loadConfig to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(ValidationError);
      expect((error as ValidationError).details).toEqual([
        { field: "API_KEYS", issue: "Required" },
        { field: "DATABASE_URL", issue: "Required" }
      ]);
    }
  });

  it("rejects invalid integer, boolean, enum, and URL values", () => {
    expect(() => loadConfig({ ...requiredEnv, PORT: "0" })).toThrow(
      "PORT must be an integer between 1 and 65535"
    );
    expect(() => loadConfig({ ...requiredEnv, DEMO_MODE: "maybe" })).toThrow(
      "DEMO_MODE must be one of: true, false"
    );
    expect(() => loadConfig({ ...requiredEnv, POLLING_ENABLED: "yes" })).toThrow(
      "POLLING_ENABLED must be one of: true, false"
    );
    expect(() => loadConfig({ ...requiredEnv, LOG_LEVEL: "verbose" })).toThrow(
      "LOG_LEVEL must be one of: trace, debug, info, warn, error, fatal"
    );
    expect(() => loadConfig({ ...requiredEnv, REDIS_URL: "http://localhost:6379" })).toThrow(
      "REDIS_URL must be a valid redis:// or rediss:// URL"
    );
  });
});
