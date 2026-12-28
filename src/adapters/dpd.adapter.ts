import { mapDpdStatus } from "@/adapters/status-maps/dpd.map.js";
import type { CarrierAdapter, CarrierTrackOptions, NormalizedEvent, RawCarrierEvent } from "@/adapters/types.js";
import { generateDedupKey } from "@/lib/dedup.js";
import { CarrierError, RateLimitError, ValidationError } from "@/lib/errors.js";

type FetchInit = {
  method?: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
};

type FetchLike = (input: string | URL, init?: FetchInit) => Promise<Response>;

type DpdAdapterOptions = {
  apiBaseUrl?: string;
  fetchFn?: FetchLike;
  now?: () => Date;
};

const defaultDpdApiBaseUrl = "https://tracking.dpd.de/rest/plc/en_US";
const carrier = "dpd";

export class DpdAdapter implements CarrierAdapter {
  readonly carrier = carrier;
  private readonly apiBaseUrl: string;
  private readonly fetchFn: FetchLike;
  private readonly now: () => Date;

  constructor(options: DpdAdapterOptions = {}) {
    this.apiBaseUrl = options.apiBaseUrl ?? defaultDpdApiBaseUrl;
    this.fetchFn = options.fetchFn ?? fetch;
    this.now = options.now ?? (() => new Date());
  }

  async track(trackingNumber: string, options?: CarrierTrackOptions): Promise<NormalizedEvent[]> {
    const response = await this.fetchFn(this.buildUrl(trackingNumber), {
      method: "GET",
      headers: { accept: "application/json" },
      ...(options?.signal ? { signal: options.signal } : {})
    });

    if (response.status === 429) {
      throw this.createRateLimitError(response, trackingNumber);
    }

    if (response.status === 404) {
      return [this.createUnknownEvent(trackingNumber)];
    }

    if (isHtmlResponse(response) && !response.ok) {
      throw this.createCarrierError(response, trackingNumber);
    }

    if (response.status >= 500 || !response.ok) {
      throw this.createCarrierError(response, trackingNumber);
    }

    const payload = await readJson(response);
    return parseDpdPayload(payload, trackingNumber).map((event) => normalizeDpdEvent(event));
  }

  private buildUrl(trackingNumber: string): string {
    return `${this.apiBaseUrl.replace(/\/$/, "")}/${encodeURIComponent(trackingNumber)}`;
  }

  private createRateLimitError(response: Response, trackingNumber: string): RateLimitError {
    const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
    const details = { carrier, trackingNumber, retryAfterMs };
    return new RateLimitError("DPD tracking API rate limited the request", details as { retryAfterMs?: number });
  }

  private createCarrierError(response: Response, trackingNumber: string): CarrierError {
    const contentType = response.headers.get("content-type") ?? undefined;
    return new CarrierError("DPD tracking API request failed", {
      carrier,
      statusCode: response.status,
      details: { carrier, trackingNumber, statusCode: response.status, contentType }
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
      description: "DPD tracking number not found",
      location: null,
      carrierTimestamp,
      dedupKey: generateDedupKey({ carrier, trackingNumber, carrierStatus, carrierTimestamp })
    };
  }
}

async function readJson(response: Response): Promise<unknown> {
  if (isHtmlResponse(response)) {
    throw new ValidationError("DPD response payload is malformed", [
      { field: "response", issue: "Expected JSON but received HTML" }
    ]);
  }

  try {
    return await response.json();
  } catch (error) {
    throw new ValidationError("DPD response payload is malformed", [
      { field: "response", issue: "Must be valid JSON" }
    ], error);
  }
}

function parseDpdPayload(payload: unknown, trackingNumber: string): RawCarrierEvent[] {
  const events = extractDpdEvents(payload);

  if (!Array.isArray(events)) {
    throw malformedDpdPayload("events", "Must be an array");
  }

  return events.map((event, index) => parseDpdEvent(event, index, trackingNumber));
}

function extractDpdEvents(payload: unknown): unknown {
  if (!isRecord(payload)) {
    return undefined;
  }

  const response = payload.parcelLifeCycleResponse;
  const data = isRecord(response) ? response.parcelLifeCycleData : undefined;
  if (isRecord(data) && Array.isArray(data.statusInfo)) {
    return data.statusInfo;
  }

  if (Array.isArray(payload.statusInfo)) {
    return payload.statusInfo;
  }

  return Array.isArray(payload.events) ? payload.events : undefined;
}

function parseDpdEvent(event: unknown, index: number, trackingNumber: string): RawCarrierEvent {
  if (!isRecord(event)) {
    throw malformedDpdPayload(`events[${index}]`, "Must be an object");
  }

  const carrierStatus = getRequiredText(event.status ?? event.statusCode, `events[${index}].status`);
  const carrierTimestamp = parseDpdTimestamp(event, index);

  return {
    carrier,
    trackingNumber,
    carrierStatus,
    description: getOptionalText(event.description ?? event.label),
    location: buildLocation([event.depotName, event.city, event.country ?? event.countryCode]),
    carrierTimestamp
  };
}

function parseDpdTimestamp(event: Record<string, unknown>, index: number): Date {
  const timestamp = getOptionalText(event.dateTime ?? event.timestamp);
  if (timestamp !== null) {
    return parseTimestamp(timestamp, `events[${index}].timestamp`);
  }

  const date = getOptionalText(event.date);
  const time = getOptionalText(event.time);
  if (date !== null && time === null && date.includes("T")) {
    return parseTimestamp(date, `events[${index}].date`);
  }

  if (date !== null && time !== null) {
    return parseTimestamp(`${date}T${time}Z`, `events[${index}].date`);
  }

  throw malformedDpdPayload(`events[${index}].timestamp`, "Must include timestamp or date and time");
}

function normalizeDpdEvent(event: RawCarrierEvent): NormalizedEvent {
  return {
    ...event,
    normalizedStatus: mapDpdStatus(event.carrierStatus),
    dedupKey: generateDedupKey({
      carrier: event.carrier,
      trackingNumber: event.trackingNumber,
      carrierStatus: event.carrierStatus,
      carrierTimestamp: event.carrierTimestamp
    })
  };
}

function parseTimestamp(value: string, field: string): Date {
  const timestamp = new Date(value);

  if (Number.isNaN(timestamp.getTime())) {
    throw malformedDpdPayload(field, "Must be a valid date");
  }

  return timestamp;
}

function getRequiredText(value: unknown, field: string): string {
  const text = getOptionalText(value);
  if (text === null) {
    throw malformedDpdPayload(field, "Required");
  }

  return text;
}

function getOptionalText(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function buildLocation(parts: unknown[]): string | null {
  const location = parts.map((part) => getOptionalText(part)).filter((part): part is string => part !== null);
  return location.join(", ") || null;
}

function parseRetryAfterMs(value: string | null): number | undefined {
  if (value === null) {
    return undefined;
  }

  const seconds = Number.parseInt(value, 10);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined;
}

function isHtmlResponse(response: Response): boolean {
  return (response.headers.get("content-type") ?? "").toLowerCase().includes("text/html");
}

function malformedDpdPayload(field: string, issue: string): ValidationError {
  return new ValidationError("DPD response payload is malformed", [{ field, issue }]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
