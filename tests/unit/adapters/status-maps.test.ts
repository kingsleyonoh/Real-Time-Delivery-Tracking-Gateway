import { describe, expect, it } from "vitest";
import {
  canonicalStatuses,
  type CarrierAdapter,
  type NormalizedEvent,
  type RawCarrierEvent
} from "@/adapters/types.js";
import { mapDhlStatus } from "@/adapters/status-maps/dhl.map.js";
import { mapDpdStatus } from "@/adapters/status-maps/dpd.map.js";
import { mapGlsStatus } from "@/adapters/status-maps/gls.map.js";

describe("carrier adapter shared types", () => {
  it("exports the canonical shipment statuses from PRD Section 4", () => {
    expect(canonicalStatuses).toEqual([
      "registered",
      "in_transit",
      "out_for_delivery",
      "delivered",
      "failed_attempt",
      "returned",
      "exception",
      "unknown"
    ]);
  });

  it("types adapter inputs and normalized outputs without carrier-specific payload leakage", () => {
    const rawEvent: RawCarrierEvent = {
      carrier: "dhl",
      trackingNumber: "JD014600006209000000",
      carrierStatus: "transit",
      description: "Shipment is in transit",
      location: "Bonn, DE",
      carrierTimestamp: new Date("2026-05-05T10:30:00.000Z")
    };
    const normalizedEvent: NormalizedEvent = {
      carrier: "dhl",
      trackingNumber: rawEvent.trackingNumber,
      carrierStatus: rawEvent.carrierStatus,
      normalizedStatus: "in_transit",
      description: rawEvent.description,
      location: rawEvent.location,
      carrierTimestamp: rawEvent.carrierTimestamp,
      dedupKey: "dhl:JD014600006209000000:transit:2026-05-05T10:30:00.000Z"
    };
    const adapter: CarrierAdapter = {
      carrier: "dhl",
      track: async () => [normalizedEvent]
    };

    expect(rawEvent.carrier).toBe("dhl");
    expect(adapter.carrier).toBe("dhl");
    expect(Object.keys(normalizedEvent)).not.toContain("rawPayload");
  });
});

describe("DHL status map", () => {
  it("maps DHL carrier statuses into canonical statuses", () => {
    expect(mapDhlStatus("pre-transit")).toBe("registered");
    expect(mapDhlStatus("transit")).toBe("in_transit");
    expect(mapDhlStatus("out-for-delivery")).toBe("out_for_delivery");
    expect(mapDhlStatus("delivered")).toBe("delivered");
    expect(mapDhlStatus("failure")).toBe("failed_attempt");
    expect(mapDhlStatus("returned")).toBe("returned");
    expect(mapDhlStatus("exception")).toBe("exception");
  });

  it("maps unknown DHL statuses to unknown", () => {
    expect(mapDhlStatus("carrier-specific-new-status")).toBe("unknown");
    expect(mapDhlStatus("")).toBe("unknown");
  });
});

describe("DPD status map", () => {
  it("maps DPD carrier statuses into canonical statuses", () => {
    expect(mapDpdStatus("ACCEPTED")).toBe("registered");
    expect(mapDpdStatus("IN_TRANSIT")).toBe("in_transit");
    expect(mapDpdStatus("OUT_FOR_DELIVERY")).toBe("out_for_delivery");
    expect(mapDpdStatus("DELIVERED")).toBe("delivered");
    expect(mapDpdStatus("NOT_DELIVERED")).toBe("failed_attempt");
    expect(mapDpdStatus("RETURNED")).toBe("returned");
    expect(mapDpdStatus("EXCEPTION")).toBe("exception");
  });

  it("maps unknown DPD statuses to unknown", () => {
    expect(mapDpdStatus("CUSTOMS_DELAYED")).toBe("unknown");
    expect(mapDpdStatus("")).toBe("unknown");
  });
});

describe("GLS status map", () => {
  it("maps GLS carrier statuses into canonical statuses", () => {
    expect(mapGlsStatus("PREADVICE")).toBe("registered");
    expect(mapGlsStatus("INTRANSIT")).toBe("in_transit");
    expect(mapGlsStatus("IN DELIVERY")).toBe("out_for_delivery");
    expect(mapGlsStatus("DELIVERED")).toBe("delivered");
    expect(mapGlsStatus("NOT DELIVERED")).toBe("failed_attempt");
    expect(mapGlsStatus("RETURNED")).toBe("returned");
    expect(mapGlsStatus("EXCEPTION")).toBe("exception");
  });

  it("maps unknown GLS statuses to unknown", () => {
    expect(mapGlsStatus("CUSTOMS HOLD")).toBe("unknown");
    expect(mapGlsStatus("")).toBe("unknown");
  });
});
