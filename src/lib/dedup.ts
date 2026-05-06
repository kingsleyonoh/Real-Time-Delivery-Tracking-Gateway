import { ValidationError } from "./errors.js";

const supportedCarriers = ["dhl", "dpd", "gls"] as const;

export type DedupCarrier = (typeof supportedCarriers)[number];

export type DedupKeyInput = {
  carrier: string;
  trackingNumber: string;
  carrierStatus: string;
  carrierTimestamp: string | Date;
};

function assertRequiredString(value: string, field: string): string {
  const normalizedValue = value.trim();

  if (normalizedValue.length === 0) {
    throw new ValidationError(`${field} is required`, [{ field, issue: "Required" }]);
  }

  return normalizedValue;
}

function normalizeCarrier(carrier: string): DedupCarrier {
  const normalizedCarrier = carrier.trim().toLowerCase();

  if (!supportedCarriers.includes(normalizedCarrier as DedupCarrier)) {
    throw new ValidationError(`carrier must be one of: ${supportedCarriers.join(", ")}`, [
      { field: "carrier", issue: `Must be one of: ${supportedCarriers.join(", ")}` }
    ]);
  }

  return normalizedCarrier as DedupCarrier;
}

function normalizeTimestamp(value: string | Date): string {
  const timestamp = value instanceof Date ? value : new Date(value);

  if (Number.isNaN(timestamp.getTime())) {
    throw new ValidationError("carrierTimestamp must be a valid date", [
      { field: "carrierTimestamp", issue: "Must be a valid date" }
    ]);
  }

  return timestamp.toISOString();
}

export function generateDedupKey(input: DedupKeyInput): string {
  const carrier = normalizeCarrier(input.carrier);
  const trackingNumber = assertRequiredString(input.trackingNumber, "trackingNumber");
  const carrierStatus = assertRequiredString(input.carrierStatus, "carrierStatus");
  const carrierTimestampIso = normalizeTimestamp(input.carrierTimestamp);

  return [carrier, trackingNumber, carrierStatus, carrierTimestampIso].join(":");
}
