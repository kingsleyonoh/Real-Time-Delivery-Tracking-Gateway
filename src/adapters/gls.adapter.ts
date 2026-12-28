import { mapGlsStatus } from "@/adapters/status-maps/gls.map.js";
import type { CarrierAdapter, CarrierTrackOptions, NormalizedEvent, RawCarrierEvent } from "@/adapters/types.js";
import { generateDedupKey } from "@/lib/dedup.js";
import { CarrierError, RateLimitError, ValidationError } from "@/lib/errors.js";

type FetchInit = {
  method?: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
};

type FetchLike = (input: string | URL, init?: FetchInit) => Promise<Response>;

type GlsAdapterOptions = {
  apiBaseUrl?: string;
  fetchFn?: FetchLike;
  now?: () => Date;
};

const defaultGlsApiBaseUrl = "https://gls-group.com/app/service/open/rest/EU/en/rstt001";
const carrier = "gls";

export class GlsAdapter implements CarrierAdapter {
  readonly carrier = carrier;
  private readonly apiBaseUrl: string;
  private readonly fetchFn: FetchLike;
  private readonly now: () => Date;

  constructor(options: GlsAdapterOptions = {}) {
    this.apiBaseUrl = options.apiBaseUrl ?? defaultGlsApiBaseUrl;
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

    if (response.status >= 500 || !response.ok) {
      throw this.createCarrierError(response, trackingNumber);
    }

    const payload = await readJson(response);
    return parseGlsPayload(payload, trackingNumber).map((event) => normalizeGlsEvent(event));
  }

  private buildUrl(trackingNumber: string): string {
    const url = new URL(this.apiBaseUrl);
    url.searchParams.set("match", trackingNumber);
    return url.toString();
  }

  private createRateLimitError(response: Response, trackingNumber: string): RateLimitError {
    const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
    const details = { carrier, trackingNumber, retryAfterMs };
    return new RateLimitError("GLS tracking API rate limited the request", details as { retryAfterMs?: number });
  }

  private createCarrierError(response: Response, trackingNumber: string): CarrierError {
    return new CarrierError("GLS tracking API request failed", {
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
      description: "GLS tracking number not found",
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
    throw new ValidationError("GLS response payload is malformed", [
      { field: "response", issue: "Must be valid JSON" }
    ], error);
  }
}

function parseGlsPayload(payload: unknown, trackingNumber: string): RawCarrierEvent[] {
  const events = extractGlsEvents(payload);

  if (!Array.isArray(events)) {
    throw malformedGlsPayload("tuStatus", "Must be an array");
  }

  return events.map((event, index) => parseGlsEvent(event, index, trackingNumber));
}

function extractGlsEvents(payload: unknown): unknown {
  if (!isRecord(payload)) {
    return undefined;
  }

  if (Array.isArray(payload.tuStatus)) {
    return payload.tuStatus;
  }

  if (Array.isArray(payload.history)) {
    return payload.history;
  }

  return Array.isArray(payload.events) ? payload.events : undefined;
}

function parseGlsEvent(event: unknown, index: number, trackingNumber: string): RawCarrierEvent {
  if (!isRecord(event)) {
    throw malformedGlsPayload(`tuStatus[${index}]`, "Must be an object");
  }

  const carrierStatus = getRequiredText(event.evtCode ?? event.status, `tuStatus[${index}].evtCode`);
  const date = getRequiredText(event.date, `tuStatus[${index}].date`);
  const time = getRequiredText(event.time, `tuStatus[${index}].time`);

  return {
    carrier,
    trackingNumber,
    carrierStatus,
    description: getOptionalText(event.evtDscr ?? event.description),
    location: extractGlsLocation(event),
    carrierTimestamp: parseCetTimestamp(date, time, index)
  };
}

function normalizeGlsEvent(event: RawCarrierEvent): NormalizedEvent {
  return {
    ...event,
    normalizedStatus: mapGlsStatus(event.carrierStatus),
    dedupKey: generateDedupKey({
      carrier: event.carrier,
      trackingNumber: event.trackingNumber,
      carrierStatus: event.carrierStatus,
      carrierTimestamp: event.carrierTimestamp
    })
  };
}

function parseCetTimestamp(date: string, time: string, index: number): Date {
  const dateMatch = /^(?<day>\d{2})\.(?<month>\d{2})\.(?<year>\d{4})$/.exec(date);
  const timeMatch = /^(?<hour>\d{2}):(?<minute>\d{2})(?::(?<second>\d{2}))?$/.exec(time);

  if (dateMatch?.groups === undefined || timeMatch?.groups === undefined) {
    throw malformedGlsPayload(`tuStatus[${index}].date`, "Must include dd.mm.yyyy date and hh:mm time");
  }

  const day = Number.parseInt(dateMatch.groups.day, 10);
  const month = Number.parseInt(dateMatch.groups.month, 10);
  const year = Number.parseInt(dateMatch.groups.year, 10);
  const hour = Number.parseInt(timeMatch.groups.hour, 10);
  const minute = Number.parseInt(timeMatch.groups.minute, 10);
  const second = Number.parseInt(timeMatch.groups.second ?? "0", 10);
  const timestamp = new Date(Date.UTC(year, month - 1, day, hour - 1, minute, second));

  if (Number.isNaN(timestamp.getTime())) {
    throw malformedGlsPayload(`tuStatus[${index}].date`, "Must be a valid CET timestamp");
  }

  return timestamp;
}

function extractGlsLocation(event: Record<string, unknown>): string | null {
  const address = event.address;
  if (isRecord(address)) {
    return buildLocation([address.city, address.countryCode ?? address.country]);
  }

  return buildLocation([event.city, event.countryCode ?? event.country]);
}

function getRequiredText(value: unknown, field: string): string {
  const text = getOptionalText(value);
  if (text === null) {
    throw malformedGlsPayload(field, "Required");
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

function malformedGlsPayload(field: string, issue: string): ValidationError {
  return new ValidationError("GLS response payload is malformed", [{ field, issue }]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
