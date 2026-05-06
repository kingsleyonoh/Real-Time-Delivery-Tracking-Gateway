import { describe, expect, it, vi } from "vitest";
import { DpdAdapter } from "@/adapters/dpd.adapter.js";
import { CarrierError, ValidationError } from "@/lib/errors.js";

const trackingNumber = "05123456789123";
const apiBaseUrl = "https://tracking.dpd.de/rest/plc/en_US";
const fixedNow = new Date("2026-05-05T12:00:00.000Z");

type MockFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers }
  });
}

function htmlResponse(body: string, status = 503): Response {
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" }
  });
}

function createAdapter(fetchFn: MockFetch): DpdAdapter {
  return new DpdAdapter({
    apiBaseUrl,
    fetchFn,
    now: () => fixedNow
  });
}

const dpdSuccessPayload = {
  parcelLifeCycleResponse: {
    parcelLifeCycleData: {
      statusInfo: [
        {
          status: "IN_TRANSIT",
          description: "Parcel is in transit",
          date: "2026-05-05",
          time: "10:30:00",
          depotName: "Depot Hamburg",
          city: "Hamburg",
          country: "DE"
        },
        {
          status: "ACCEPTED",
          description: "Parcel data received",
          date: "2026-05-05T08:00:00+02:00"
        }
      ]
    }
  }
};

describe("DPD adapter", () => {
  it("calls DPD without authentication and normalizes tracking events", async () => {
    const fetchFn = vi.fn<MockFetch>(async () => jsonResponse(dpdSuccessPayload));
    const adapter = createAdapter(fetchFn);

    const events = await adapter.track(trackingNumber);

    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(String(url)).toBe(`${apiBaseUrl}/${trackingNumber}`);
    expect(init?.headers).toEqual({ accept: "application/json" });
    expect(events).toEqual([
      {
        carrier: "dpd",
        trackingNumber,
        carrierStatus: "IN_TRANSIT",
        normalizedStatus: "in_transit",
        description: "Parcel is in transit",
        location: "Depot Hamburg, Hamburg, DE",
        carrierTimestamp: new Date("2026-05-05T10:30:00.000Z"),
        dedupKey: "dpd:05123456789123:IN_TRANSIT:2026-05-05T10:30:00.000Z"
      },
      {
        carrier: "dpd",
        trackingNumber,
        carrierStatus: "ACCEPTED",
        normalizedStatus: "registered",
        description: "Parcel data received",
        location: null,
        carrierTimestamp: new Date("2026-05-05T06:00:00.000Z"),
        dedupKey: "dpd:05123456789123:ACCEPTED:2026-05-05T06:00:00.000Z"
      }
    ]);
  });

  it("returns an unknown event when DPD returns 404", async () => {
    const fetchFn = vi.fn<MockFetch>(async () => jsonResponse({ message: "not found" }, 404));
    const adapter = createAdapter(fetchFn);

    await expect(adapter.track(trackingNumber)).resolves.toEqual([
      {
        carrier: "dpd",
        trackingNumber,
        carrierStatus: "NOT_FOUND",
        normalizedStatus: "unknown",
        description: "DPD tracking number not found",
        location: null,
        carrierTimestamp: fixedNow,
        dedupKey: "dpd:05123456789123:NOT_FOUND:2026-05-05T12:00:00.000Z"
      }
    ]);
  });

  it("throws CarrierError with content-type context when DPD returns HTML", async () => {
    const fetchFn = vi.fn<MockFetch>(async () => htmlResponse("<html>maintenance</html>", 502));
    const adapter = createAdapter(fetchFn);

    await expect(adapter.track(trackingNumber)).rejects.toMatchObject({
      carrier: "dpd",
      code: "CARRIER_ERROR",
      statusCode: 502,
      details: {
        carrier: "dpd",
        trackingNumber,
        statusCode: 502,
        contentType: "text/html; charset=utf-8"
      }
    });
    await expect(adapter.track(trackingNumber)).rejects.toBeInstanceOf(CarrierError);
  });

  it("throws CarrierError with context when DPD returns 5xx JSON", async () => {
    const fetchFn = vi.fn<MockFetch>(async () => jsonResponse({ detail: "upstream unavailable" }, 503));
    const adapter = createAdapter(fetchFn);

    await expect(adapter.track(trackingNumber)).rejects.toMatchObject({
      carrier: "dpd",
      code: "CARRIER_ERROR",
      statusCode: 503,
      details: {
        carrier: "dpd",
        trackingNumber,
        statusCode: 503
      }
    });
  });

  it("throws ValidationError for malformed DPD payloads", async () => {
    const fetchFn = vi.fn<MockFetch>(async () => jsonResponse({ parcelLifeCycleResponse: {} }));
    const adapter = createAdapter(fetchFn);

    await expect(adapter.track(trackingNumber)).rejects.toThrow(ValidationError);
    await expect(adapter.track(trackingNumber)).rejects.toThrow("DPD response payload is malformed");
  });
});
