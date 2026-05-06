import { describe, expect, it, vi } from "vitest";
import { DhlAdapter } from "@/adapters/dhl.adapter.js";
import { CarrierError, RateLimitError, ValidationError } from "@/lib/errors.js";

const trackingNumber = "JD014600006209000000";
const apiBaseUrl = "https://api-eu.dhl.com/track/shipments";
const apiKey = "dhl-test-key";
const fixedNow = new Date("2026-05-05T12:00:00.000Z");

type MockFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers }
  });
}

function createAdapter(fetchFn: MockFetch): DhlAdapter {
  return new DhlAdapter({
    apiBaseUrl,
    apiKey,
    fetchFn,
    now: () => fixedNow
  });
}

const dhlSuccessPayload = {
  shipments: [
    {
      id: trackingNumber,
      events: [
        {
          timestamp: "2026-05-05T10:30:00+01:00",
          statusCode: "transit",
          status: "In transit",
          description: "Shipment processed at parcel center",
          location: {
            address: {
              addressLocality: "Bonn",
              countryCode: "DE"
            }
          }
        },
        {
          timestamp: "2026-05-05T08:00:00+01:00",
          statusCode: "pre-transit",
          status: "Registered",
          description: "Shipment information received"
        }
      ]
    }
  ]
};

describe("DHL adapter", () => {
  it("calls DHL with the API key and normalizes tracking events", async () => {
    const fetchFn = vi.fn<MockFetch>(async () => jsonResponse(dhlSuccessPayload));
    const adapter = createAdapter(fetchFn);

    const events = await adapter.track(trackingNumber);

    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(String(url)).toBe(`${apiBaseUrl}?trackingNumber=${trackingNumber}`);
    expect(init?.headers).toEqual({ "DHL-API-Key": apiKey, accept: "application/json" });
    expect(events).toEqual([
      {
        carrier: "dhl",
        trackingNumber,
        carrierStatus: "transit",
        normalizedStatus: "in_transit",
        description: "Shipment processed at parcel center",
        location: "Bonn, DE",
        carrierTimestamp: new Date("2026-05-05T09:30:00.000Z"),
        dedupKey: "dhl:JD014600006209000000:transit:2026-05-05T09:30:00.000Z"
      },
      {
        carrier: "dhl",
        trackingNumber,
        carrierStatus: "pre-transit",
        normalizedStatus: "registered",
        description: "Shipment information received",
        location: null,
        carrierTimestamp: new Date("2026-05-05T07:00:00.000Z"),
        dedupKey: "dhl:JD014600006209000000:pre-transit:2026-05-05T07:00:00.000Z"
      }
    ]);
    expect(Object.keys(events[0] ?? {})).not.toContain("rawPayload");
  });

  it("throws RateLimitError with retry context when DHL returns 429", async () => {
    const fetchFn = vi.fn<MockFetch>(async () => jsonResponse({ detail: "too many requests" }, 429, {
      "retry-after": "30"
    }));
    const adapter = createAdapter(fetchFn);

    await expect(adapter.track(trackingNumber)).rejects.toMatchObject({
      code: "RATE_LIMITED",
      details: {
        carrier: "dhl",
        trackingNumber,
        retryAfterMs: 30_000
      }
    });
    await expect(adapter.track(trackingNumber)).rejects.toBeInstanceOf(RateLimitError);
  });

  it("returns an unknown event when DHL returns 404", async () => {
    const fetchFn = vi.fn<MockFetch>(async () => jsonResponse({ title: "not found" }, 404));
    const adapter = createAdapter(fetchFn);

    await expect(adapter.track(trackingNumber)).resolves.toEqual([
      {
        carrier: "dhl",
        trackingNumber,
        carrierStatus: "NOT_FOUND",
        normalizedStatus: "unknown",
        description: "DHL tracking number not found",
        location: null,
        carrierTimestamp: fixedNow,
        dedupKey: "dhl:JD014600006209000000:NOT_FOUND:2026-05-05T12:00:00.000Z"
      }
    ]);
  });

  it("throws CarrierError with context when DHL returns 5xx", async () => {
    const fetchFn = vi.fn<MockFetch>(async () => jsonResponse({ detail: "upstream unavailable" }, 503));
    const adapter = createAdapter(fetchFn);

    await expect(adapter.track(trackingNumber)).rejects.toMatchObject({
      carrier: "dhl",
      code: "CARRIER_ERROR",
      statusCode: 503,
      details: {
        carrier: "dhl",
        trackingNumber,
        statusCode: 503
      }
    });
    await expect(adapter.track(trackingNumber)).rejects.toBeInstanceOf(CarrierError);
  });

  it("throws ValidationError for malformed DHL payloads", async () => {
    const fetchFn = vi.fn<MockFetch>(async () => jsonResponse({ shipments: [{ events: "bad" }] }));
    const adapter = createAdapter(fetchFn);

    await expect(adapter.track(trackingNumber)).rejects.toThrow(ValidationError);
    await expect(adapter.track(trackingNumber)).rejects.toThrow("DHL response payload is malformed");
  });
});
