import { describe, expect, it } from "vitest";
import { batchActiveShipments, type ActiveShipmentForPolling } from "@/polling/batches.js";

function shipment(id: number): ActiveShipmentForPolling {
  return {
    id: `shipment-${id}`,
    trackingNumber: `TRACK-${id}`
  };
}

describe("batchActiveShipments", () => {
  it("groups exactly ten active shipments into one default batch", () => {
    const shipments = Array.from({ length: 10 }, (_, index) => shipment(index + 1));

    expect(batchActiveShipments(shipments)).toEqual([shipments]);
  });

  it("preserves order while splitting overflow shipments into configurable batches", () => {
    const shipments = Array.from({ length: 11 }, (_, index) => shipment(index + 1));

    expect(batchActiveShipments(shipments, { batchSize: 4 })).toEqual([
      shipments.slice(0, 4),
      shipments.slice(4, 8),
      shipments.slice(8)
    ]);
  });

  it("returns no batches for an empty active shipment list", () => {
    expect(batchActiveShipments([])).toEqual([]);
  });

  it("rejects non-positive batch sizes", () => {
    expect(() => batchActiveShipments([shipment(1)], { batchSize: 0 })).toThrow(
      "batchSize must be a positive integer"
    );
  });
});
