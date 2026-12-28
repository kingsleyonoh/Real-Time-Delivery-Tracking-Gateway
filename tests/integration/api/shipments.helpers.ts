import {
  shipments,
  trackingEvents,
  type Carrier,
  type JsonObject,
  type ShipmentStatus
} from "@/db/schema.js";
import type { DatabaseClient } from "@/db/client.js";

export const databaseUrl =
  process.env.DATABASE_URL ?? "postgresql://postgres:postgres@localhost:35432/tracking";
export const redisUrl = process.env.REDIS_URL ?? "redis://localhost:26379";
export const apiKey = "dev-key-1";
export const testPrefix = `B011${process.pid}${Date.now()}`;

export function testConfig() {
  return {
    server: {
      port: 0,
      host: "127.0.0.1",
      nodeEnv: "test" as const,
      apiKeys: [apiKey],
      demoMode: false
    },
    database: { url: databaseUrl },
    redis: { url: redisUrl },
    carriers: {
      dhl: {
        apiKey: "safe-placeholder",
        apiBaseUrl: "https://api-eu.dhl.com/track/shipments",
        pollIntervalMs: 60_000
      },
      dpd: {
        apiBaseUrl: "https://tracking.dpd.de/rest/plc/en_US",
        pollIntervalMs: 60_000
      },
      gls: {
        apiBaseUrl: "https://gls-group.com/app/service/open/rest/EU/en/rstt001",
        pollIntervalMs: 60_000
      }
    },
    polling: { enabled: false, batchSize: 10 },
    websocket: { maxConnections: 1000, heartbeatIntervalMs: 30_000 },
    cleanup: { staleShipmentDays: 30, streamMaxLength: 10_000 },
    logging: { level: "error" as const }
  };
}

export async function deleteShipmentFixtures(databaseClient: DatabaseClient): Promise<void> {
  await databaseClient.pool.query(
    "delete from tracking_events where shipment_id in (select id from shipments where tracking_number like $1)",
    [`${testPrefix}%`]
  );
  await databaseClient.pool.query("delete from shipments where tracking_number like $1", [
    `${testPrefix}%`
  ]);
}

export async function insertShipment(
  databaseClient: DatabaseClient,
  input: {
    trackingNumber: string;
    carrier: Carrier;
    currentStatus?: ShipmentStatus;
    lastEventAt?: Date | null;
    createdAt?: Date;
    deletedAt?: Date | null;
  }
): Promise<string> {
  const [row] = await databaseClient.db
    .insert(shipments)
    .values({
      trackingNumber: input.trackingNumber,
      carrier: input.carrier,
      currentStatus: input.currentStatus ?? "registered",
      lastEventAt: input.lastEventAt ?? null,
      createdAt: input.createdAt,
      updatedAt: input.createdAt,
      deletedAt: input.deletedAt ?? null
    })
    .returning({ id: shipments.id });

  if (!row) {
    throw new Error("Failed to insert shipment fixture");
  }

  return row.id;
}

export async function insertTrackingEvent(
  databaseClient: DatabaseClient,
  input: {
    shipmentId: string;
    dedupKey: string;
    carrier: Carrier;
    carrierStatus: string;
    normalizedStatus: ShipmentStatus;
    carrierTimestamp: Date;
    receivedAt?: Date;
    location?: string | null;
    description?: string | null;
    rawPayload?: JsonObject;
  }
): Promise<string> {
  const [row] = await databaseClient.db
    .insert(trackingEvents)
    .values({
      shipmentId: input.shipmentId,
      dedupKey: input.dedupKey,
      carrier: input.carrier,
      carrierStatus: input.carrierStatus,
      normalizedStatus: input.normalizedStatus,
      carrierTimestamp: input.carrierTimestamp,
      receivedAt: input.receivedAt,
      location: input.location ?? null,
      description: input.description ?? null,
      rawPayload: input.rawPayload ?? { source: "integration-test" }
    })
    .returning({ id: trackingEvents.id });

  if (!row) {
    throw new Error("Failed to insert tracking event fixture");
  }

  return row.id;
}
