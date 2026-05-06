import type { CanonicalStatus } from "@/adapters/types.js";

const dhlStatusMap: Readonly<Record<string, CanonicalStatus>> = {
  "pre-transit": "registered",
  "label-created": "registered",
  "shipment-information-received": "registered",
  transit: "in_transit",
  "in-transit": "in_transit",
  "out-for-delivery": "out_for_delivery",
  delivered: "delivered",
  failure: "failed_attempt",
  "failed-attempt": "failed_attempt",
  returned: "returned",
  exception: "exception",
  unknown: "unknown"
};

export function mapDhlStatus(carrierStatus: string): CanonicalStatus {
  const key = carrierStatus.trim().toLowerCase();
  return dhlStatusMap[key] ?? "unknown";
}
