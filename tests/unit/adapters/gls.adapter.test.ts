import { describe, expect, it, vi } from "vitest";
import { GlsAdapter } from "@/adapters/gls.adapter.js";
import { CarrierError, ValidationError } from "@/lib/errors.js";

const trackingNumber = "Z12345678901";
const apiBaseUrl = "https://gls-group.com/app/service/open/rest/EU/en/rstt001";
const fixedNow = new Date("2026-05-05T12:00:00.000Z");

type MockFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}

function createAdapter(fetchFn: MockFetch): GlsAdapter {
  return new GlsAdapter({
    apiBaseUrl,
    fetchFn,
    now: () => fixedNow
  });
}

const glsSuccessPayload = {
  tuStatus: [
    {
      evtCode: "INDELIVERY",
      evtDscr: "The parcel is expected to be delivered during the day.",
      date: "15.01.2026",
      time: "09:30",
      address: {
        city: "Neuenstein",
        countryCode: "DE"
      }
    },
    {
      evtCode: "DELIVERED",
      evtDscr: "The parcel has been delivered.",
      date: "15.01.2026",
      time: "14:45:30",
      city: "Berlin",
      country: "DE"
    }
  ]
};

describe("GLS adapter", () => {
  it("calls GLS without authentication and normalizes CET timestamps to UTC", async () => {
    const fetchFn = vi.fn<MockFetch>(async () => jsonResponse(glsSuccessPayload));
    const adapter = createAdapter(fetchFn);

    const events = await adapter.track(trackingNumber);

    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(String(url)).toBe(`${apiBaseUrl}?match=${trackingNumber}`);
    expect(init?.headers).toEqual({ accept: "application/json" });
    expect(events).toEqual([
      {
        carrier: "gls",
        trackingNumber,
        carrierStatus: "INDELIVERY",
        normalizedStatus: "out_for_delivery",
        description: "The parcel is expected to be delivered during the day.",
        location: "Neuenstein, DE",
        carrierTimestamp: new Date("2026-01-15T08:30:00.000Z"),
        dedupKey: "gls:Z12345678901:INDELIVERY:2026-01-15T08:30:00.000Z"
      },
      {
        carrier: "gls",
        trackingNumber,
        carrierStatus: "DELIVERED",
        normalizedStatus: "delivered",
        description: "The parcel has been delivered.",
        location: "Berlin, DE",
        carrierTimestamp: new Date("2026-01-15T13:45:30.000Z"),
        dedupKey: "gls:Z12345678901:DELIVERED:2026-01-15T13:45:30.000Z"
      }
    ]);
  });

  it("returns an unknown event when GLS returns 404", async () => {
    const fetchFn = vi.fn<MockFetch>(async () => jsonResponse({ message: "not found" }, 404));
    const adapter = createAdapter(fetchFn);

    await expect(adapter.track(trackingNumber)).resolves.toEqual([
      {
        carrier: "gls",
        trackingNumber,
        carrierStatus: "NOT_FOUND",
        normalizedStatus: "unknown",
        description: "GLS tracking number not found",
        location: null,
        carrierTimestamp: fixedNow,
        dedupKey: "gls:Z12345678901:NOT_FOUND:2026-05-05T12:00:00.000Z"
      }
    ]);
  });

  it("throws CarrierError with context when GLS returns 5xx", async () => {
    const fetchFn = vi.fn<MockFetch>(async () => jsonResponse({ detail: "upstream unavailable" }, 503));
    const adapter = createAdapter(fetchFn);

    await expect(adapter.track(trackingNumber)).rejects.toMatchObject({
      carrier: "gls",
      code: "CARRIER_ERROR",
      statusCode: 503,
      details: {
        carrier: "gls",
        trackingNumber,
        statusCode: 503
      }
    });
    await expect(adapter.track(trackingNumber)).rejects.toBeInstanceOf(CarrierError);
  });

  it("throws ValidationError for malformed GLS payloads", async () => {
    const fetchFn = vi.fn<MockFetch>(async () => jsonResponse({ tuStatus: "bad" }));
    const adapter = createAdapter(fetchFn);

    await expect(adapter.track(trackingNumber)).rejects.toThrow(ValidationError);
    await expect(adapter.track(trackingNumber)).rejects.toThrow("GLS response payload is malformed");
  });
});
