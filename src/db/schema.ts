import { relations, sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid
} from "drizzle-orm/pg-core";

export const carriers = ["dhl", "dpd", "gls"] as const;
export type Carrier = (typeof carriers)[number];

export const shipmentStatuses = [
  "registered",
  "in_transit",
  "out_for_delivery",
  "delivered",
  "failed_attempt",
  "returned",
  "exception",
  "unknown"
] as const;
export type ShipmentStatus = (typeof shipmentStatuses)[number];

export type JsonObject = Record<string, unknown>;

export const shipments = pgTable(
  "shipments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    trackingNumber: text("tracking_number").notNull(),
    carrier: text("carrier").$type<Carrier>().notNull(),
    currentStatus: text("current_status").$type<ShipmentStatus>().notNull(),
    origin: jsonb("origin").$type<JsonObject>(),
    destination: jsonb("destination").$type<JsonObject>(),
    estimatedDelivery: timestamp("estimated_delivery"),
    lastEventAt: timestamp("last_event_at"),
    metadata: jsonb("metadata").$type<JsonObject>().notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
    deletedAt: timestamp("deleted_at")
  },
  (table) => [
    unique("shipments_tracking_number_carrier_unique").on(table.trackingNumber, table.carrier),
    index("shipments_carrier_idx").on(table.carrier),
    index("shipments_current_status_idx").on(table.currentStatus)
  ]
);

export const trackingEvents = pgTable(
  "tracking_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shipmentId: uuid("shipment_id")
      .notNull()
      .references(() => shipments.id, { onDelete: "restrict", onUpdate: "cascade" }),
    dedupKey: text("dedup_key").notNull(),
    carrier: text("carrier").$type<Carrier>().notNull(),
    carrierStatus: text("carrier_status").notNull(),
    normalizedStatus: text("normalized_status").$type<ShipmentStatus>().notNull(),
    location: text("location"),
    description: text("description"),
    carrierTimestamp: timestamp("carrier_timestamp").notNull(),
    receivedAt: timestamp("received_at").defaultNow(),
    rawPayload: jsonb("raw_payload").$type<JsonObject>().notNull()
  },
  (table) => [
    unique("tracking_events_dedup_key_unique").on(table.dedupKey),
    index("tracking_events_shipment_id_idx").on(table.shipmentId),
    index("tracking_events_dedup_key_idx").on(table.dedupKey),
    index("tracking_events_carrier_timestamp_idx").on(table.carrierTimestamp)
  ]
);

export const carrierConfigs = pgTable(
  "carrier_configs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    carrier: text("carrier").$type<Carrier>().notNull(),
    pollIntervalMs: integer("poll_interval_ms").notNull().default(60_000),
    maxRetries: integer("max_retries").notNull().default(3),
    backoffBaseMs: integer("backoff_base_ms").notNull().default(1_000),
    enabled: boolean("enabled").default(true),
    apiBaseUrl: text("api_base_url").notNull(),
    pollAttempts: integer("poll_attempts").notNull().default(0),
    pollErrors: integer("poll_errors").notNull().default(0),
    lastPolledAt: timestamp("last_polled_at"),
    lastErrorAt: timestamp("last_error_at"),
    lastErrorMessage: text("last_error_message"),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow()
  },
  (table) => [unique("carrier_configs_carrier_unique").on(table.carrier)]
);

export const shipmentsRelations = relations(shipments, ({ many }) => ({
  trackingEvents: many(trackingEvents)
}));

export const trackingEventsRelations = relations(trackingEvents, ({ one }) => ({
  shipment: one(shipments, {
    fields: [trackingEvents.shipmentId],
    references: [shipments.id]
  })
}));
