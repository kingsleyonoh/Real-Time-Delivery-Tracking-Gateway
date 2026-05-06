import { describe, expect, it, vi } from "vitest";
import { createRedisStreamPublisher, trackingEventsStreamName } from "@/events/stream.js";

describe("Redis tracking event stream publisher", () => {
  it("publishes a JSON-safe payload to the default tracking stream", async () => {
    const client = {
      xAdd: vi.fn<() => Promise<string>>().mockResolvedValue("1700000000000-0"),
      isOpen: true
    };
    const publisher = createRedisStreamPublisher({ client });

    const messageId = await publisher.publish({
      eventId: "event-1",
      shipmentId: "shipment-1",
      trackingNumber: "JD014600006209000000",
      dedupKey: "dhl:JD014600006209000000:TRANSIT:2026-05-05T10:30:00.000Z",
      carrier: "dhl",
      carrierStatus: "TRANSIT",
      normalizedStatus: "in_transit",
      location: "Berlin, DE",
      description: "Processed at facility",
      carrierTimestamp: new Date("2026-05-05T10:30:00.000Z"),
      receivedAt: new Date("2026-05-05T10:31:00.000Z")
    });

    expect(messageId).toBe("1700000000000-0");
    expect(client.xAdd).toHaveBeenCalledWith(trackingEventsStreamName, "*", {
      payload: JSON.stringify({
        eventId: "event-1",
        shipmentId: "shipment-1",
        trackingNumber: "JD014600006209000000",
        dedupKey: "dhl:JD014600006209000000:TRANSIT:2026-05-05T10:30:00.000Z",
        carrier: "dhl",
        carrierStatus: "TRANSIT",
        normalizedStatus: "in_transit",
        location: "Berlin, DE",
        description: "Processed at facility",
        carrierTimestamp: "2026-05-05T10:30:00.000Z",
        receivedAt: "2026-05-05T10:31:00.000Z"
      })
    });
  });

  it("supports configurable stream names", async () => {
    const client = {
      xAdd: vi.fn<() => Promise<string>>().mockResolvedValue("1700000000001-0"),
      isOpen: true
    };
    const publisher = createRedisStreamPublisher({
      client,
      streamName: "custom:tracking:events"
    });

    await publisher.publish({
      eventId: "event-2",
      shipmentId: "shipment-2",
      trackingNumber: "05123456789123",
      dedupKey: "dpd:05123456789123:ACCEPTED:2026-05-05T06:00:00.000Z",
      carrier: "dpd",
      carrierStatus: "ACCEPTED",
      normalizedStatus: "registered",
      location: null,
      description: null,
      carrierTimestamp: "2026-05-05T06:00:00.000Z",
      receivedAt: "2026-05-05T06:01:00.000Z"
    });

    expect(client.xAdd).toHaveBeenCalledWith(
      "custom:tracking:events",
      "*",
      expect.objectContaining({ payload: expect.any(String) })
    );
  });
});
