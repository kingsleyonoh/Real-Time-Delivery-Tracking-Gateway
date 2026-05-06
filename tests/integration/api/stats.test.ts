import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildServer } from "@/server.js";
import { closeDatabaseClient, createDatabaseClient, type DatabaseClient } from "@/db/client.js";
import {
  apiKey,
  databaseUrl,
  deleteShipmentFixtures,
  insertShipment,
  insertTrackingEvent,
  testConfig,
  testPrefix
} from "./shipments.helpers.js";

describe("stats API", () => {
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

  it("returns active shipment counts, today's event count, and carrier stats", async () => {
    const today = new Date();
    const yesterday = new Date(today.getTime() - 86_400_000);
    const dhlActive = await insertShipment(databaseClient, {
      trackingNumber: `${testPrefix}STATDHL01`,
      carrier: "dhl",
      currentStatus: "registered"
    });
    const glsActive = await insertShipment(databaseClient, {
      trackingNumber: `${testPrefix}STATGLS01`,
      carrier: "gls",
      currentStatus: "exception"
    });
    await insertShipment(databaseClient, {
      trackingNumber: `${testPrefix}STATDPD01`,
      carrier: "dpd",
      currentStatus: "delivered"
    });
    const deleted = await insertShipment(databaseClient, {
      trackingNumber: `${testPrefix}STATDEL01`,
      carrier: "dhl",
      deletedAt: today
    });

    await insertTrackingEvent(databaseClient, {
      shipmentId: dhlActive,
      dedupKey: `${testPrefix}:stats:dhl:today`,
      carrier: "dhl",
      carrierStatus: "PU",
      normalizedStatus: "in_transit",
      carrierTimestamp: today,
      receivedAt: today
    });
    await insertTrackingEvent(databaseClient, {
      shipmentId: glsActive,
      dedupKey: `${testPrefix}:stats:gls:today`,
      carrier: "gls",
      carrierStatus: "EX",
      normalizedStatus: "exception",
      carrierTimestamp: today,
      receivedAt: today
    });
    await insertTrackingEvent(databaseClient, {
      shipmentId: deleted,
      dedupKey: `${testPrefix}:stats:dhl:yesterday`,
      carrier: "dhl",
      carrierStatus: "OLD",
      normalizedStatus: "in_transit",
      carrierTimestamp: yesterday,
      receivedAt: yesterday
    });

    const response = await server.inject({
      method: "GET",
      url: "/api/stats",
      headers: { "x-api-key": apiKey }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      active_shipments: expect.any(Number),
      events_today: expect.any(Number),
      carrier_stats: {
        dhl: {
          active_shipments: expect.any(Number),
          events_today: expect.any(Number),
          error_rate: null,
          errors: null
        },
        dpd: {
          active_shipments: expect.any(Number),
          events_today: expect.any(Number),
          error_rate: null,
          errors: null
        },
        gls: {
          active_shipments: expect.any(Number),
          events_today: expect.any(Number),
          error_rate: null,
          errors: null
        }
      },
      metrics_limitations: [
        "Carrier poll failure counters are not persisted yet; carrier error rates are reported as null."
      ]
    });
    expect(response.json().carrier_stats.dhl.active_shipments).toBeGreaterThanOrEqual(1);
    expect(response.json().carrier_stats.gls.active_shipments).toBeGreaterThanOrEqual(1);
    expect(response.json().events_today).toBeGreaterThanOrEqual(2);
  });

  it("rejects missing and invalid API keys on stats", async () => {
    const missing = await server.inject({ method: "GET", url: "/api/stats" });
    const invalid = await server.inject({
      method: "GET",
      url: "/api/stats",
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
});
