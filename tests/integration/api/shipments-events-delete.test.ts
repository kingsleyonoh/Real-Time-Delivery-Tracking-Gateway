import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildServer } from "@/server.js";
import { closeDatabaseClient, createDatabaseClient, type DatabaseClient } from "@/db/client.js";
import { shipments, trackingEvents } from "@/db/schema.js";
import {
  apiKey,
  databaseUrl,
  deleteShipmentFixtures,
  insertShipment,
  insertTrackingEvent,
  testConfig,
  testPrefix
} from "./shipments.helpers.js";

describe("shipment events and deletion API", () => {
  let databaseClient: DatabaseClient;
  let server: Awaited<ReturnType<typeof buildServer>>;

  beforeEach(async () => {
    databaseClient = createDatabaseClient({ databaseUrl });
    server = await buildServer({
      logger: false,
      config: testConfig(),
      databaseClient,
      rateLimit: { windowMs: 1_000 }
    });
  });

  afterEach(async () => {
    await deleteShipmentFixtures(databaseClient);
    await server.close();
    await closeDatabaseClient(databaseClient);
  });

  it("returns a shipment event timeline in chronological oldest-first order", async () => {
    const shipmentId = await insertShipment(databaseClient, {
      trackingNumber: `${testPrefix}TIMELINE01`,
      carrier: "dhl",
      currentStatus: "out_for_delivery",
      lastEventAt: new Date("2026-05-06T10:00:00.000Z")
    });
    await insertTrackingEvent(databaseClient, {
      shipmentId,
      dedupKey: `${testPrefix}:timeline:newest`,
      carrier: "dhl",
      carrierStatus: "OD",
      normalizedStatus: "out_for_delivery",
      carrierTimestamp: new Date("2026-05-06T10:00:00.000Z"),
      description: "Out for delivery"
    });
    await insertTrackingEvent(databaseClient, {
      shipmentId,
      dedupKey: `${testPrefix}:timeline:oldest`,
      carrier: "dhl",
      carrierStatus: "PU",
      normalizedStatus: "in_transit",
      carrierTimestamp: new Date("2026-05-06T08:00:00.000Z"),
      description: "Picked up"
    });

    const response = await server.inject({
      method: "GET",
      url: `/api/shipments/${shipmentId}/events`,
      headers: { "x-api-key": apiKey }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      events: [
        { shipment_id: shipmentId, normalized_status: "in_transit", description: "Picked up" },
        {
          shipment_id: shipmentId,
          normalized_status: "out_for_delivery",
          description: "Out for delivery"
        }
      ],
      order: "oldest_first"
    });
  });

  it("returns 404 for unknown or deleted shipment event timelines", async () => {
    const deletedId = await insertShipment(databaseClient, {
      trackingNumber: `${testPrefix}EVENTDEL01`,
      carrier: "gls",
      deletedAt: new Date("2026-05-06T12:00:00.000Z")
    });

    const unknown = await server.inject({
      method: "GET",
      url: "/api/shipments/00000000-0000-0000-0000-000000000001/events",
      headers: { "x-api-key": apiKey }
    });
    const deleted = await server.inject({
      method: "GET",
      url: `/api/shipments/${deletedId}/events`,
      headers: { "x-api-key": apiKey }
    });

    expect(unknown.statusCode).toBe(404);
    expect(deleted.statusCode).toBe(404);
    expect(unknown.json()).toMatchObject({
      error: { code: "NOT_FOUND", message: "Shipment not found" }
    });
  });

  it("rejects missing and invalid API keys on shipment event timelines", async () => {
    const shipmentId = await insertShipment(databaseClient, {
      trackingNumber: `${testPrefix}EVENTAUTH1`,
      carrier: "dhl"
    });

    const missing = await server.inject({
      method: "GET",
      url: `/api/shipments/${shipmentId}/events`
    });
    const invalid = await server.inject({
      method: "GET",
      url: `/api/shipments/${shipmentId}/events`,
      headers: { "x-api-key": "wrong-key" }
    });

    expect(missing.statusCode).toBe(401);
    expect(invalid.statusCode).toBe(401);
    expect(missing.json()).toMatchObject({
      error: { code: "UNAUTHORIZED", message: "Missing API key" }
    });
    expect(invalid.json()).toMatchObject({
      error: { code: "UNAUTHORIZED", message: "Invalid API key" }
    });
  });

  it("soft-deletes a shipment, preserves tracking events, and hides it from reads", async () => {
    const shipmentId = await insertShipment(databaseClient, {
      trackingNumber: `${testPrefix}DELETE001`,
      carrier: "dpd",
      currentStatus: "in_transit"
    });
    await insertTrackingEvent(databaseClient, {
      shipmentId,
      dedupKey: `${testPrefix}:delete:event`,
      carrier: "dpd",
      carrierStatus: "IN_TRANSIT",
      normalizedStatus: "in_transit",
      carrierTimestamp: new Date("2026-05-06T09:00:00.000Z")
    });

    const response = await server.inject({
      method: "DELETE",
      url: `/api/shipments/${shipmentId}`,
      headers: { "x-api-key": apiKey }
    });
    const detail = await server.inject({
      method: "GET",
      url: `/api/shipments/${shipmentId}`,
      headers: { "x-api-key": apiKey }
    });
    const list = await server.inject({
      method: "GET",
      url: "/api/shipments",
      headers: { "x-api-key": apiKey }
    });
    const [storedShipment] = await databaseClient.db
      .select({ deletedAt: shipments.deletedAt })
      .from(shipments)
      .where(eq(shipments.id, shipmentId));
    const eventCount = await databaseClient.db
      .select({ count: sql<number>`count(*)::int` })
      .from(trackingEvents)
      .where(eq(trackingEvents.shipmentId, shipmentId));

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ deleted: true });
    expect(storedShipment?.deletedAt).toBeInstanceOf(Date);
    expect(eventCount[0]?.count).toBe(1);
    expect(detail.statusCode).toBe(404);
    expect(list.json().shipments).not.toContainEqual(expect.objectContaining({ id: shipmentId }));
  });

  it("returns 404 when deleting an unknown or already deleted shipment", async () => {
    const shipmentId = await insertShipment(databaseClient, {
      trackingNumber: `${testPrefix}DELETE404`,
      carrier: "dhl"
    });
    const first = await server.inject({
      method: "DELETE",
      url: `/api/shipments/${shipmentId}`,
      headers: { "x-api-key": apiKey }
    });
    const second = await server.inject({
      method: "DELETE",
      url: `/api/shipments/${shipmentId}`,
      headers: { "x-api-key": apiKey }
    });
    const unknown = await server.inject({
      method: "DELETE",
      url: "/api/shipments/00000000-0000-0000-0000-000000000001",
      headers: { "x-api-key": apiKey }
    });

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(404);
    expect(unknown.statusCode).toBe(404);
  });

  it("rejects missing and invalid API keys on shipment deletion", async () => {
    const shipmentId = await insertShipment(databaseClient, {
      trackingNumber: `${testPrefix}DELETEAUTH`,
      carrier: "gls"
    });

    const missing = await server.inject({
      method: "DELETE",
      url: `/api/shipments/${shipmentId}`
    });
    const invalid = await server.inject({
      method: "DELETE",
      url: `/api/shipments/${shipmentId}`,
      headers: { "x-api-key": "wrong-key" }
    });

    expect(missing.statusCode).toBe(401);
    expect(invalid.statusCode).toBe(401);
  });
});
