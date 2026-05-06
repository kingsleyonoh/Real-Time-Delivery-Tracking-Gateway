import { describe, expect, it, vi } from "vitest";
import {
  broadcastTrackingEvent,
  createInMemoryWebSocketConnectionRegistry,
  parseTrackingEventStreamFields
} from "@/ws/broadcaster.js";
import type { TrackingEventStreamPayload } from "@/events/stream.js";
import type { SubscriptionRegistry } from "@/ws/subscriptions.js";

function payload(overrides: Partial<TrackingEventStreamPayload> = {}): TrackingEventStreamPayload {
  return {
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
    receivedAt: "2026-05-05T10:31:00.000Z",
    ...overrides
  };
}

function subscriptionRegistry(connectionIds: string[]): Pick<SubscriptionRegistry, "getConnectionIds"> {
  return {
    getConnectionIds: vi.fn<SubscriptionRegistry["getConnectionIds"]>().mockResolvedValue(connectionIds)
  };
}

function silentLogger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
  };
}

describe("WebSocket stream broadcaster", () => {
  it("parses the JSON payload field from Redis Stream messages", () => {
    expect(parseTrackingEventStreamFields(["payload", JSON.stringify(payload())])).toEqual(payload());
  });

  it("rejects malformed stream payloads so the consumer can log and ack explicitly", () => {
    expect(() => parseTrackingEventStreamFields(["payload", "{"])).toThrow("Tracking event stream payload must be valid JSON");
  });

  it("fans out tracking events to subscribed connected sockets", async () => {
    const registry = createInMemoryWebSocketConnectionRegistry();
    const firstSocket = { send: vi.fn() };
    const secondSocket = { send: vi.fn() };
    registry.register("conn-1", firstSocket);
    registry.register("conn-2", secondSocket);

    const result = await broadcastTrackingEvent(payload(), {
      subscriptions: subscriptionRegistry(["conn-1", "conn-2"]),
      connections: registry
    });

    expect(result).toEqual({ subscribers: 2, sent: 2, staleConnections: 0, failedSends: 0 });
    expect(firstSocket.send).toHaveBeenCalledWith(JSON.stringify(payload()));
    expect(secondSocket.send).toHaveBeenCalledWith(JSON.stringify(payload()));
  });

  it("does not send when no clients are subscribed to the tracking number", async () => {
    const registry = createInMemoryWebSocketConnectionRegistry();

    const result = await broadcastTrackingEvent(payload(), {
      subscriptions: subscriptionRegistry([]),
      connections: registry,
      logger: silentLogger()
    });

    expect(result).toEqual({ subscribers: 0, sent: 0, staleConnections: 0, failedSends: 0 });
  });

  it("counts stale subscription entries when the connection id has no socket", async () => {
    const registry = createInMemoryWebSocketConnectionRegistry();
    registry.register("conn-1", { send: vi.fn() });

    const result = await broadcastTrackingEvent(payload(), {
      subscriptions: subscriptionRegistry(["conn-1", "missing-conn"]),
      connections: registry,
      logger: silentLogger()
    });

    expect(result).toEqual({ subscribers: 2, sent: 1, staleConnections: 1, failedSends: 0 });
  });

  it("continues broadcasting to other sockets when one send fails", async () => {
    const registry = createInMemoryWebSocketConnectionRegistry();
    const failingSocket = {
      send: vi.fn(() => {
        throw new Error("socket closed");
      })
    };
    const healthySocket = { send: vi.fn() };
    registry.register("conn-1", failingSocket);
    registry.register("conn-2", healthySocket);

    const result = await broadcastTrackingEvent(payload(), {
      subscriptions: subscriptionRegistry(["conn-1", "conn-2"]),
      connections: registry,
      logger: silentLogger()
    });

    expect(result).toEqual({ subscribers: 2, sent: 1, staleConnections: 0, failedSends: 1 });
    expect(healthySocket.send).toHaveBeenCalledWith(JSON.stringify(payload()));
  });
});
