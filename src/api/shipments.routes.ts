import { and, asc, desc, eq, isNull, sql, type SQL } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { type DatabaseClient } from "@/db/client.js";
import { shipments, trackingEvents, type Carrier, type ShipmentStatus } from "@/db/schema.js";
import { NotFoundError } from "@/lib/errors.js";
import {
  encodeShipmentCursor,
  parseCreateShipmentBody,
  parseListShipmentsQuery
} from "./shipments.validation.js";

export type ShipmentRouteOptions = {
  databaseClient: DatabaseClient;
};

type ShipmentRow = typeof shipments.$inferSelect;
type TrackingEventRow = typeof trackingEvents.$inferSelect;

function serializeShipment(row: ShipmentRow): Record<string, unknown> {
  return {
    id: row.id,
    tracking_number: row.trackingNumber,
    carrier: row.carrier,
    current_status: row.currentStatus,
    origin: row.origin,
    destination: row.destination,
    estimated_delivery: row.estimatedDelivery,
    last_event_at: row.lastEventAt,
    metadata: row.metadata,
    created_at: row.createdAt,
    updated_at: row.updatedAt
  };
}

function serializeTrackingEvent(row: TrackingEventRow): Record<string, unknown> {
  return {
    id: row.id,
    shipment_id: row.shipmentId,
    dedup_key: row.dedupKey,
    carrier: row.carrier,
    carrier_status: row.carrierStatus,
    normalized_status: row.normalizedStatus,
    location: row.location,
    description: row.description,
    carrier_timestamp: row.carrierTimestamp,
    received_at: row.receivedAt,
    raw_payload: row.rawPayload
  };
}

function toPgTimestamp(value: Date): string {
  return value.toISOString().replace("T", " ").replace("Z", "");
}

async function findShipmentByTracking(
  options: ShipmentRouteOptions,
  trackingNumber: string,
  carrier: Carrier
): Promise<ShipmentRow | undefined> {
  const [row] = await options.databaseClient.db
    .select()
    .from(shipments)
    .where(and(eq(shipments.trackingNumber, trackingNumber), eq(shipments.carrier, carrier)))
    .limit(1);

  return row;
}

async function createShipment(
  options: ShipmentRouteOptions,
  input: ReturnType<typeof parseCreateShipmentBody>
): Promise<{ row: ShipmentRow; created: boolean }> {
  const existing = await findShipmentByTracking(options, input.trackingNumber, input.carrier);

  if (existing) {
    return { row: existing, created: false };
  }

  const [inserted] = await options.databaseClient.db
    .insert(shipments)
    .values({
      trackingNumber: input.trackingNumber,
      carrier: input.carrier,
      currentStatus: "registered",
      metadata: input.metadata
    })
    .onConflictDoNothing()
    .returning();

  if (inserted) {
    return { row: inserted, created: true };
  }

  const duplicate = await findShipmentByTracking(options, input.trackingNumber, input.carrier);

  if (!duplicate) {
    throw new Error("Shipment insert conflicted but duplicate row was not found");
  }

  return { row: duplicate, created: false };
}

function baseListConditions(query: ReturnType<typeof parseListShipmentsQuery>): SQL[] {
  const conditions: SQL[] = [isNull(shipments.deletedAt)];

  if (query.carrier) {
    conditions.push(eq(shipments.carrier, query.carrier));
  }

  if (query.status) {
    conditions.push(eq(shipments.currentStatus, query.status));
  }

  if (query.createdAfter) {
    conditions.push(sql`${shipments.createdAt} >= ${toPgTimestamp(query.createdAfter)}::timestamp`);
  }

  if (query.createdBefore) {
    conditions.push(sql`${shipments.createdAt} <= ${toPgTimestamp(query.createdBefore)}::timestamp`);
  }

  return conditions;
}

function listConditions(query: ReturnType<typeof parseListShipmentsQuery>): SQL[] {
  const conditions = baseListConditions(query);
  const sortAt = sql<Date>`coalesce(${shipments.lastEventAt}, ${shipments.createdAt})`;

  if (query.cursor) {
    const cursorTimestamp = toPgTimestamp(query.cursor.lastEventAt);

    conditions.push(
      sql`(${sortAt} < ${cursorTimestamp}::timestamp or (${sortAt} = ${cursorTimestamp}::timestamp and ${shipments.id} < ${query.cursor.id}))`
    );
  }

  return conditions;
}

function effectiveCursorDate(row: ShipmentRow): Date {
  return row.lastEventAt ?? row.createdAt ?? new Date(0);
}

async function listShipments(
  options: ShipmentRouteOptions,
  query: ReturnType<typeof parseListShipmentsQuery>
): Promise<{ rows: ShipmentRow[]; total: number; cursor: string | null }> {
  const sortAt = sql<Date>`coalesce(${shipments.lastEventAt}, ${shipments.createdAt})`;
  const totalRows = await options.databaseClient.db
    .select({ count: sql<number>`count(*)::int` })
    .from(shipments)
    .where(and(...baseListConditions(query)));
  const rows = await options.databaseClient.db
    .select()
    .from(shipments)
    .where(and(...listConditions(query)))
    .orderBy(desc(sortAt), desc(shipments.id))
    .limit(query.pageSize + 1);
  const pageRows = rows.slice(0, query.pageSize);
  const lastRow = pageRows[pageRows.length - 1];
  const cursor = rows.length > query.pageSize && lastRow
    ? encodeShipmentCursor({ lastEventAt: effectiveCursorDate(lastRow), id: lastRow.id })
    : null;

  return { rows: pageRows, total: totalRows[0]?.count ?? 0, cursor };
}

async function getShipmentDetail(
  options: ShipmentRouteOptions,
  id: string
): Promise<{ shipment: ShipmentRow; events: TrackingEventRow[] }> {
  const [shipment] = await options.databaseClient.db
    .select()
    .from(shipments)
    .where(and(eq(shipments.id, id), isNull(shipments.deletedAt)))
    .limit(1);

  if (!shipment) {
    throw new NotFoundError("Shipment not found");
  }

  const events = await options.databaseClient.db
    .select()
    .from(trackingEvents)
    .where(eq(trackingEvents.shipmentId, id))
    .orderBy(desc(trackingEvents.carrierTimestamp), desc(trackingEvents.id));

  return { shipment, events };
}

async function ensureVisibleShipment(options: ShipmentRouteOptions, id: string): Promise<void> {
  const [shipment] = await options.databaseClient.db
    .select({ id: shipments.id })
    .from(shipments)
    .where(and(eq(shipments.id, id), isNull(shipments.deletedAt)))
    .limit(1);

  if (!shipment) {
    throw new NotFoundError("Shipment not found");
  }
}

async function getShipmentTimeline(
  options: ShipmentRouteOptions,
  id: string
): Promise<TrackingEventRow[]> {
  await ensureVisibleShipment(options, id);

  return await options.databaseClient.db
    .select()
    .from(trackingEvents)
    .where(eq(trackingEvents.shipmentId, id))
    .orderBy(asc(trackingEvents.carrierTimestamp), asc(trackingEvents.id));
}

async function softDeleteShipment(options: ShipmentRouteOptions, id: string): Promise<void> {
  const now = new Date();
  const [deleted] = await options.databaseClient.db
    .update(shipments)
    .set({ deletedAt: now, updatedAt: now })
    .where(and(eq(shipments.id, id), isNull(shipments.deletedAt)))
    .returning({ id: shipments.id });

  if (!deleted) {
    throw new NotFoundError("Shipment not found");
  }
}

export const registerShipmentsRoutes: FastifyPluginAsync<ShipmentRouteOptions> = async (server, options) => {
  server.post("/api/shipments", async (request, reply) => {
    const input = parseCreateShipmentBody(request.body);
    const result = await createShipment(options, input);

    reply.status(result.created ? 201 : 200).send(serializeShipment(result.row));
  });

  server.get("/api/shipments", async (request) => {
    const query = parseListShipmentsQuery(request.query);
    const result = await listShipments(options, query);

    return {
      shipments: result.rows.map(serializeShipment),
      total: result.total,
      cursor: result.cursor
    };
  });

  server.get<{ Params: { id: string } }>("/api/shipments/:id", async (request) => {
    const { shipment, events } = await getShipmentDetail(options, request.params.id);

    return {
      ...serializeShipment(shipment),
      events: events.map(serializeTrackingEvent)
    };
  });

  server.get<{ Params: { id: string } }>("/api/shipments/:id/events", async (request) => {
    const events = await getShipmentTimeline(options, request.params.id);

    return {
      events: events.map(serializeTrackingEvent),
      order: "oldest_first"
    };
  });

  server.delete<{ Params: { id: string } }>("/api/shipments/:id", async (request) => {
    await softDeleteShipment(options, request.params.id);

    return { deleted: true };
  });
};
