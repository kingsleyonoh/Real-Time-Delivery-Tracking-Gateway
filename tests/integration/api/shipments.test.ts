import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildServer } from "@/server.js";
import { closeDatabaseClient, createDatabaseClient, type DatabaseClient } from "@/db/client.js";
import { shipments } from "@/db/schema.js";
import {
  apiKey,
  databaseUrl,
  deleteShipmentFixtures,
  insertShipment,
  testConfig,
  testPrefix
} from "./shipments.helpers.js";

describe("shipments API", () => {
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

  it("registers a new shipment with registered status", async () => {
    const response = await server.inject({
      method: "POST",
      url: "/api/shipments",
      headers: { "x-api-key": apiKey },
      payload: {
        tracking_number: `${testPrefix}DHL123456`,
        carrier: "dhl",
        metadata: { source: "integration-test" }
      }
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      tracking_number: `${testPrefix}DHL123456`,
      carrier: "dhl",
      current_status: "registered",
      metadata: { source: "integration-test" }
    });
    expect(response.json().id).toEqual(expect.any(String));
  });

  it("rejects missing API keys on shipment creation", async () => {
    const response = await server.inject({
      method: "POST",
      url: "/api/shipments",
      payload: { tracking_number: `${testPrefix}DHL123456`, carrier: "dhl" }
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({
      error: { code: "UNAUTHORIZED", message: "Missing API key" }
    });
  });

  it("rejects invalid API keys on shipment listing", async () => {
    const response = await server.inject({
      method: "GET",
      url: "/api/shipments",
      headers: { "x-api-key": "wrong-key" }
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({
      error: { code: "UNAUTHORIZED", message: "Invalid API key" }
    });
  });

  it("returns the existing shipment for duplicate carrier and tracking number", async () => {
    const payload = { tracking_number: `${testPrefix}DHLDUP1234`, carrier: "dhl" };
    const first = await server.inject({
      method: "POST",
      url: "/api/shipments",
      headers: { "x-api-key": apiKey },
      payload
    });
    const second = await server.inject({
      method: "POST",
      url: "/api/shipments",
      headers: { "x-api-key": apiKey },
      payload
    });

    const count = await databaseClient.db
      .select({ count: sql<number>`count(*)::int` })
      .from(shipments)
      .where(sql`${shipments.trackingNumber} = ${payload.tracking_number}`);

    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(200);
    expect(second.json().id).toBe(first.json().id);
    expect(count[0]?.count).toBe(1);
  });

  it("rejects invalid carrier and tracking number with carrier format rules", async () => {
    const invalidCarrier = await server.inject({
      method: "POST",
      url: "/api/shipments",
      headers: { "x-api-key": apiKey },
      payload: { tracking_number: `${testPrefix}DHL123456`, carrier: "ups" }
    });
    const invalidTracking = await server.inject({
      method: "POST",
      url: "/api/shipments",
      headers: { "x-api-key": apiKey },
      payload: { tracking_number: "bad-number", carrier: "dpd" }
    });

    expect(invalidCarrier.statusCode).toBe(400);
    expect(invalidCarrier.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        details: [{ field: "carrier", issue: "Must be one of: dhl, dpd, gls" }]
      }
    });
    expect(invalidTracking.statusCode).toBe(400);
    expect(invalidTracking.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid tracking number format for carrier DPD",
        details: [
          {
            field: "tracking_number",
            issue: "DPD tracking numbers must be 11-14 digits"
          }
        ]
      }
    });
  });

  it("lists shipments with filters and a composite cursor", async () => {
    const firstId = await insertShipment(databaseClient, {
      trackingNumber: `${testPrefix}LIST000001`,
      carrier: "dhl",
      currentStatus: "registered",
      lastEventAt: new Date("2026-05-05T08:00:00.000Z"),
      createdAt: new Date("2026-05-05T07:00:00.000Z")
    });
    const secondId = await insertShipment(databaseClient, {
      trackingNumber: `${testPrefix}LIST000002`,
      carrier: "dhl",
      currentStatus: "registered",
      lastEventAt: new Date("2026-05-05T09:00:00.000Z"),
      createdAt: new Date("2026-05-05T08:00:00.000Z")
    });
    await insertShipment(databaseClient, {
      trackingNumber: `${testPrefix}LIST000003`,
      carrier: "gls",
      currentStatus: "delivered",
      lastEventAt: new Date("2026-05-05T10:00:00.000Z"),
      createdAt: new Date("2026-05-05T09:00:00.000Z")
    });

    const firstPage = await server.inject({
      method: "GET",
      url: `/api/shipments?carrier=dhl&status=registered&created_after=2026-05-05T06:00:00.000Z&created_before=2026-05-05T09:30:00.000Z&page_size=1`,
      headers: { "x-api-key": apiKey }
    });
    const secondPage = await server.inject({
      method: "GET",
      url: `/api/shipments?carrier=dhl&status=registered&created_after=2026-05-05T06:00:00.000Z&created_before=2026-05-05T09:30:00.000Z&page_size=1&cursor=${encodeURIComponent(firstPage.json().cursor)}`,
      headers: { "x-api-key": apiKey }
    });

    expect(firstPage.statusCode).toBe(200);
    expect(firstPage.json()).toMatchObject({
      total: 2,
      shipments: [{ id: secondId, tracking_number: `${testPrefix}LIST000002` }]
    });
    expect(firstPage.json().cursor).toEqual(expect.any(String));
    expect(secondPage.statusCode).toBe(200);
    expect(secondPage.json()).toMatchObject({
      total: 2,
      shipments: [{ id: firstId, tracking_number: `${testPrefix}LIST000001` }],
      cursor: null
    });
  });

  it("rejects invalid list filters and page sizes over 100", async () => {
    const response = await server.inject({
      method: "GET",
      url: "/api/shipments?carrier=ups&status=lost&page_size=101&created_after=not-a-date",
      headers: { "x-api-key": apiKey }
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        details: expect.arrayContaining([
          { field: "carrier", issue: "Must be one of: dhl, dpd, gls" },
          {
            field: "status",
            issue:
              "Must be one of: registered, in_transit, out_for_delivery, delivered, failed_attempt, returned, exception, unknown"
          },
          { field: "page_size", issue: "Must be an integer between 1 and 100" },
          { field: "created_after", issue: "Must be a valid ISO timestamp" }
        ])
      }
    });
  });

  it("gets shipment detail with current status and events array", async () => {
    const shipmentId = await insertShipment(databaseClient, {
      trackingNumber: `${testPrefix}DETAIL001`,
      carrier: "gls",
      currentStatus: "in_transit",
      lastEventAt: new Date("2026-05-05T10:00:00.000Z")
    });

    const response = await server.inject({
      method: "GET",
      url: `/api/shipments/${shipmentId}`,
      headers: { "x-api-key": apiKey }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      id: shipmentId,
      tracking_number: `${testPrefix}DETAIL001`,
      carrier: "gls",
      current_status: "in_transit",
      events: []
    });
  });

  it("returns 404 for unknown or deleted shipment detail", async () => {
    const deletedId = await insertShipment(databaseClient, {
      trackingNumber: `${testPrefix}DELETED001`,
      carrier: "dhl",
      deletedAt: new Date("2026-05-05T10:00:00.000Z")
    });
    const unknown = await server.inject({
      method: "GET",
      url: "/api/shipments/00000000-0000-0000-0000-000000000001",
      headers: { "x-api-key": apiKey }
    });
    const deleted = await server.inject({
      method: "GET",
      url: `/api/shipments/${deletedId}`,
      headers: { "x-api-key": apiKey }
    });

    expect(unknown.statusCode).toBe(404);
    expect(deleted.statusCode).toBe(404);
    expect(unknown.json()).toMatchObject({
      error: { code: "NOT_FOUND", message: "Shipment not found" }
    });
  });
});
