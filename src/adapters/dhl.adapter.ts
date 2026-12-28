import { mapDhlStatus } from "@/adapters/status-maps/dhl.map.js";
import type { CarrierAdapter, CarrierTrackOptions, NormalizedEvent, RawCarrierEvent } from "@/adapters/types.js";
import { generateDedupKey } from "@/lib/dedup.js";
import { CarrierError, RateLimitError, ValidationError } from "@/lib/errors.js";

type FetchInit = {
  method?: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
};

type FetchLike = (input: string | URL, init?: FetchInit) => Promise<Response>;

type DhlAdapterOptions = {
  apiKey: string;
  apiBaseUrl?: string;
  fetchFn?: FetchLike;
  now?: () => Date;
};

type DhlEventPayload = {
  timestamp: string;
  statusCode: string;
  status?: string;
  description?: string;
  location?: unknown;
};

const defaultDhlApiBaseUrl = "https://api-eu.dhl.com/track/shipments";
const carrier = "dhl";

export class DhlAdapter implements CarrierAdapter {
  readonly carrier = carrier;
  private readonly apiKey: string;
  private readonly apiBaseUrl: string;
  private readonly fetchFn: FetchLike;
  private readonly now: () => Date;

  constructor(options: DhlAdapterOptions) {
    this.apiKey = options.apiKey;
    this.apiBaseUrl = options.apiBaseUrl ?? defaultDhlApiBaseUrl;
    this.fetchFn = options.fetchFn ?? fetch;
    this.now = options.now ?? (() => new Date());
  }

  async track(trackingNumber: string, options?: CarrierTrackOptions): Promise<NormalizedEvent[]> {
    const response = await this.fetchFn(this.buildUrl(trackingNumber), {
      method: "GET",
      headers: { "DHL-API-Key": this.apiKey, accept: "application/json" },
      ...(options?.signal ? { signal: options.signal } : {})
    });

    if (response.status === 429) {
      throw this.createRateLimitError(response, trackingNumber);
    }

    if (response.status === 404) {
      return [this.createUnknownEvent(trackingNumber)];
    }

    if (response.status >= 500) {
      throw this.createCarrierError(response, trackingNumber);
    }

    if (!response.ok) {
      throw this.createCarrierError(response, trackingNumber);
    }

    const payload = await readJson(response);
    return parseDhlPayload(payload, trackingNumber).map((event) => normalizeDhlEvent(event));
  }

  private buildUrl(trackingNumber: string): string {
    const url = new URL(this.apiBaseUrl);
    url.searchParams.set("trackingNumber", trackingNumber);
    return url.toString();
  }

  private createRateLimitError(response: Response, trackingNumber: string): RateLimitError {
    const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
    const details = { carrier, trackingNumber, retryAfterMs };
    return new RateLimitError("DHL tracking API rate limited the request", details as { retryAfterMs?: number });
  }

  private createCarrierError(response: Response, trackingNumber: string): CarrierError {
    return new CarrierError("DHL tracking API request failed", {
      carrier,
      statusCode: response.status,
      details: { carrier, trackingNumber, statusCode: response.status }
    });
  }

  private createUnknownEvent(trackingNumber: string): NormalizedEvent {
    const carrierTimestamp = this.now();
    const carrierStatus = "NOT_FOUND";

    return {
      carrier,
      trackingNumber,
      carrierStatus,
      normalizedStatus: "unknown",
      description: "DHL tracking number not found",
      location: null,
      carrierTimestamp,
      dedupKey: generateDedupKey({ carrier, trackingNumber, carrierStatus, carrierTimestamp })
    };
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch (error) {
    throw new ValidationError("DHL response payload is malformed", [
      { field: "response", issue: "Must be valid JSON" }
    ], error);
  }
}

function parseDhlPayload(payload: unknown, trackingNumber: string): RawCarrierEvent[] {
  if (!isRecord(payload) || !Array.isArray(payload.shipments)) {
    throw malformedDhlPayload("shipments", "Must be an array");
  }

  const shipment = payload.shipments[0];
  if (!isRecord(shipment) || !Array.isArray(shipment.events)) {
    throw malformedDhlPayload("shipments[0].events", "Must be an array");
  }

  return shipment.events.map((event, index) => parseDhlEvent(event, index, trackingNumber));
}

function parseDhlEvent(event: unknown, index: number, trackingNumber: string): RawCarrierEvent {
  if (!isRecord(event) || typeof event.timestamp !== "string" || typeof event.statusCode !== "string") {
    throw malformedDhlPayload(`shipments[0].events[${index}]`, "Must include timestamp and statusCode");
  }

  const carrierTimestamp = new Date(event.timestamp);
  if (Number.isNaN(carrierTimestamp.getTime())) {
    throw malformedDhlPayload(`shipments[0].events[${index}].timestamp`, "Must be a valid date");
  }

  return {
    carrier,
    trackingNumber,
    carrierStatus: event.statusCode,
    description: getOptionalText(event.description) ?? getOptionalText(event.status),
    location: extractDhlLocation(event.location),
    carrierTimestamp
  };
}

function normalizeDhlEvent(event: RawCarrierEvent): NormalizedEvent {
  return {
    ...event,
    normalizedStatus: mapDhlStatus(event.carrierStatus),
    dedupKey: generateDedupKey({
      carrier: event.carrier,
      trackingNumber: event.trackingNumber,
      carrierStatus: event.carrierStatus,
      carrierTimestamp: event.carrierTimestamp
    })
  };
}

function extractDhlLocation(location: unknown): string | null {
  if (!isRecord(location) || !isRecord(location.address)) {
    return null;
  }

  const locality = getOptionalText(location.address.addressLocality);
  const countryCode = getOptionalText(location.address.countryCode);
  return [locality, countryCode].filter((part): part is string => part !== null).join(", ") || null;
}

function getOptionalText(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseRetryAfterMs(value: string | null): number | undefined {
  if (value === null) {
    return undefined;
  }

  const seconds = Number.parseInt(value, 10);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined;
}

function malformedDhlPayload(field: string, issue: string): ValidationError {
  return new ValidationError("DHL response payload is malformed", [{ field, issue }]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
