export const carriers = ["dhl", "dpd", "gls"] as const;
export type Carrier = (typeof carriers)[number];

export const canonicalStatuses = [
  "registered",
  "in_transit",
  "out_for_delivery",
  "delivered",
  "failed_attempt",
  "returned",
  "exception",
  "unknown"
] as const;

export type CanonicalStatus = (typeof canonicalStatuses)[number];

export type RawCarrierEvent = {
  carrier: Carrier;
  trackingNumber: string;
  carrierStatus: string;
  description: string | null;
  location: string | null;
  carrierTimestamp: Date;
};

export type NormalizedEvent = RawCarrierEvent & {
  normalizedStatus: CanonicalStatus;
  dedupKey: string;
};

export type CarrierTrackOptions = {
  signal?: AbortSignal;
};

export interface CarrierAdapter {
  readonly carrier: Carrier;
  track(trackingNumber: string, options?: CarrierTrackOptions): Promise<NormalizedEvent[]>;
}
