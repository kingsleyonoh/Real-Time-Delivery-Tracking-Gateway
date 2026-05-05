import { describe, expect, it } from "vitest";
import { generateDedupKey } from "@/lib/dedup.js";

describe("deduplication key generator", () => {
  it("generates deterministic keys with UTC ISO timestamps", () => {
    expect(
      generateDedupKey({
        carrier: "dhl",
        trackingNumber: " JD014600006209000000 ",
        carrierStatus: " TRANSIT ",
        carrierTimestamp: "2026-05-05T11:30:00+01:00"
      })
    ).toBe("dhl:JD014600006209000000:TRANSIT:2026-05-05T10:30:00.000Z");
  });

  it("rejects missing required fields", () => {
    expect(() =>
      generateDedupKey({
        carrier: "dhl",
        trackingNumber: "",
        carrierStatus: "TRANSIT",
        carrierTimestamp: "2026-05-05T10:30:00.000Z"
      })
    ).toThrow("trackingNumber is required");
  });

  it("rejects unsupported carriers and invalid timestamps", () => {
    expect(() =>
      generateDedupKey({
        carrier: "ups",
        trackingNumber: "1Z999",
        carrierStatus: "TRANSIT",
        carrierTimestamp: "2026-05-05T10:30:00.000Z"
      })
    ).toThrow("carrier must be one of: dhl, dpd, gls");

    expect(() =>
      generateDedupKey({
        carrier: "gls",
        trackingNumber: "GLS123",
        carrierStatus: "IN_TRANSIT",
        carrierTimestamp: "not-a-date"
      })
    ).toThrow("carrierTimestamp must be a valid date");
  });
});
