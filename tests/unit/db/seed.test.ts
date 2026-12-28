import { describe, expect, it, vi } from "vitest";
import {
  buildDefaultCarrierSeedRows,
  loadSeedOptionsFromEnv,
  seedCarrierConfigs
} from "@/db/seed.js";

describe("carrier_configs seed", () => {
  it("defaults all carriers to disabled so zero live API calls happen on default seed", () => {
    const rows = buildDefaultCarrierSeedRows();

    expect(rows).toEqual([
      expect.objectContaining({ carrier: "dhl", enabled: false, pollIntervalMs: 60_000 }),
      expect.objectContaining({ carrier: "dpd", enabled: false, pollIntervalMs: 60_000 }),
      expect.objectContaining({ carrier: "gls", enabled: false, pollIntervalMs: 60_000 })
    ]);
  });

  it("enables dhl only when enableCarriers is true and DHL_API_KEY is non-empty", () => {
    const withoutKey = buildDefaultCarrierSeedRows({
      enableCarriers: true,
      carriers: {
        dhl: {
          apiKey: "   ",
          apiBaseUrl: "https://dhl.example.test",
          pollIntervalMs: 15_000
        }
      }
    });
    const withKey = buildDefaultCarrierSeedRows({
      enableCarriers: true,
      carriers: {
        dhl: {
          apiKey: "dhl-test-key",
          apiBaseUrl: "https://dhl.example.test",
          pollIntervalMs: 15_000
        }
      }
    });

    expect(withoutKey.find((row) => row.carrier === "dhl")?.enabled).toBe(false);
    expect(withoutKey.find((row) => row.carrier === "dpd")?.enabled).toBe(true);
    expect(withoutKey.find((row) => row.carrier === "gls")?.enabled).toBe(true);
    expect(withKey.find((row) => row.carrier === "dhl")?.enabled).toBe(true);
  });

  it("uses onConflictDoNothing and reports inserted vs skipped carriers", async () => {
    const returning = vi.fn().mockResolvedValueOnce([{ carrier: "dhl" }]);
    const onConflictDoNothing = vi.fn(() => ({ returning }));
    const values = vi.fn(() => ({ onConflictDoNothing }));
    const insert = vi.fn(() => ({ values }));
    const logger = { info: vi.fn() };

    const result = await seedCarrierConfigs({ insert } as never, { logger });

    expect(onConflictDoNothing).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      inserted: ["dhl"],
      skipped: ["dpd", "gls"],
      carriers: [
        { carrier: "dhl", enabled: false },
        { carrier: "dpd", enabled: false },
        { carrier: "gls", enabled: false }
      ]
    });
    expect(logger.info).toHaveBeenCalled();
  });

  it("parses seed options from env and CLI flag without requiring API keys", () => {
    const defaultOpts = loadSeedOptionsFromEnv({}, []);
    expect(defaultOpts.enableCarriers).toBe(false);
    expect(defaultOpts.carriers?.dhl?.apiKey).toBe("");

    const flagOpts = loadSeedOptionsFromEnv({ POLL_INTERVAL_DPD_MS: "12000" }, ["--enable"]);
    expect(flagOpts.enableCarriers).toBe(true);
    expect(flagOpts.carriers?.dpd?.pollIntervalMs).toBe(12_000);
  });
});
