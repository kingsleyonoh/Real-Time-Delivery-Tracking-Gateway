import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import {
  carrierConfigs,
  carriers,
  shipmentStatuses,
  shipments,
  trackingEvents
} from "@/db/schema.js";

function columnNames(table: Parameters<typeof getTableConfig>[0]): string[] {
  return getTableConfig(table).columns.map((column) => column.name);
}

function indexNames(table: Parameters<typeof getTableConfig>[0]): string[] {
  return getTableConfig(table).indexes.map((index) => index.config.name ?? "");
}

function uniqueConstraintNames(table: Parameters<typeof getTableConfig>[0]): string[] {
  return getTableConfig(table).uniqueConstraints.map((constraint) => constraint.getName() ?? "");
}

describe("Drizzle tracking schema metadata", () => {
  it("defines the PRD carrier and shipment status unions", () => {
    expect(carriers).toEqual(["dhl", "dpd", "gls"]);
    expect(shipmentStatuses).toEqual([
      "registered",
      "in_transit",
      "out_for_delivery",
      "delivered",
      "failed_attempt",
      "returned",
      "exception",
      "unknown"
    ]);
  });

  it("defines shipments with PRD columns, uniqueness, and query indexes", () => {
    expect(getTableConfig(shipments).name).toBe("shipments");
    expect(columnNames(shipments)).toEqual([
      "id",
      "tracking_number",
      "carrier",
      "current_status",
      "origin",
      "destination",
      "estimated_delivery",
      "last_event_at",
      "metadata",
      "created_at",
      "updated_at",
      "deleted_at"
    ]);
    expect(uniqueConstraintNames(shipments)).toContain("shipments_tracking_number_carrier_unique");
    expect(indexNames(shipments)).toEqual([
      "shipments_carrier_idx",
      "shipments_current_status_idx"
    ]);
  });

  it("defines tracking_events as an immutable event log linked to shipments", () => {
    const table = getTableConfig(trackingEvents);

    expect(table.name).toBe("tracking_events");
    expect(columnNames(trackingEvents)).toEqual([
      "id",
      "shipment_id",
      "dedup_key",
      "carrier",
      "carrier_status",
      "normalized_status",
      "location",
      "description",
      "carrier_timestamp",
      "received_at",
      "raw_payload"
    ]);
    expect(uniqueConstraintNames(trackingEvents)).toContain("tracking_events_dedup_key_unique");
    expect(indexNames(trackingEvents)).toEqual([
      "tracking_events_shipment_id_idx",
      "tracking_events_dedup_key_idx",
      "tracking_events_carrier_timestamp_idx"
    ]);
    expect(table.foreignKeys).toHaveLength(1);
  });

  it("defines carrier_configs with polling defaults and a unique carrier", () => {
    expect(getTableConfig(carrierConfigs).name).toBe("carrier_configs");
    expect(columnNames(carrierConfigs)).toEqual([
      "id",
      "carrier",
      "poll_interval_ms",
      "max_retries",
      "backoff_base_ms",
      "enabled",
      "api_base_url",
      "poll_attempts",
      "poll_errors",
      "last_polled_at",
      "last_error_at",
      "last_error_message",
      "created_at",
      "updated_at"
    ]);
    expect(uniqueConstraintNames(carrierConfigs)).toContain("carrier_configs_carrier_unique");
  });
});
