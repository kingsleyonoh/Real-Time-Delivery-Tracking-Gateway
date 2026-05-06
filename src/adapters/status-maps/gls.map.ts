import type { CanonicalStatus } from "@/adapters/types.js";

const glsStatusMap: Readonly<Record<string, CanonicalStatus>> = {
  PREADVICE: "registered",
  "PRE ADVICE": "registered",
  DATA_RECEIVED: "registered",
  CREATED: "registered",
  INTRANSIT: "in_transit",
  IN_TRANSIT: "in_transit",
  TRANSIT: "in_transit",
  INDELIVERY: "out_for_delivery",
  IN_DELIVERY: "out_for_delivery",
  "IN DELIVERY": "out_for_delivery",
  OUT_FOR_DELIVERY: "out_for_delivery",
  DELIVERED: "delivered",
  NOT_DELIVERED: "failed_attempt",
  "NOT DELIVERED": "failed_attempt",
  FAILED_ATTEMPT: "failed_attempt",
  RETURNED: "returned",
  EXCEPTION: "exception",
  UNKNOWN: "unknown"
};

export function mapGlsStatus(carrierStatus: string): CanonicalStatus {
  const key = carrierStatus.trim().toUpperCase().replaceAll("-", "_");
  return glsStatusMap[key] ?? "unknown";
}
