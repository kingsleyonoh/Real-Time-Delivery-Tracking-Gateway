import type { CanonicalStatus } from "@/adapters/types.js";

const dpdStatusMap: Readonly<Record<string, CanonicalStatus>> = {
  ACCEPTED: "registered",
  CREATED: "registered",
  IN_TRANSIT: "in_transit",
  TRANSIT: "in_transit",
  OUT_FOR_DELIVERY: "out_for_delivery",
  DELIVERED: "delivered",
  NOT_DELIVERED: "failed_attempt",
  FAILED_ATTEMPT: "failed_attempt",
  RETURNED: "returned",
  EXCEPTION: "exception",
  UNKNOWN: "unknown"
};

export function mapDpdStatus(carrierStatus: string): CanonicalStatus {
  const key = carrierStatus.trim().toUpperCase().replaceAll("-", "_").replaceAll(" ", "_");
  return dpdStatusMap[key] ?? "unknown";
}
