import { Buffer } from "node:buffer";
import { carriers, shipmentStatuses, type Carrier, type JsonObject, type ShipmentStatus } from "@/db/schema.js";
import { ValidationError, type ErrorDetail } from "@/lib/errors.js";

export type CreateShipmentInput = {
  trackingNumber: string;
  carrier: Carrier;
  metadata: JsonObject;
};

export type ShipmentCursor = {
  lastEventAt: Date;
  id: string;
};

export type ListShipmentsQuery = {
  carrier?: Carrier;
  status?: ShipmentStatus;
  createdAfter?: Date;
  createdBefore?: Date;
  cursor?: ShipmentCursor;
  pageSize: number;
};

const trackingRules: Record<Carrier, { label: string; pattern: RegExp; issue: string }> = {
  dhl: {
    label: "DHL",
    pattern: /^[A-Za-z0-9]{10,39}$/,
    issue: "DHL tracking numbers must be 10-39 alphanumeric characters"
  },
  dpd: {
    label: "DPD",
    pattern: /^[0-9]{11,14}$/,
    issue: "DPD tracking numbers must be 11-14 digits"
  },
  gls: {
    label: "GLS",
    pattern: /^[A-Za-z0-9]{8,20}$/,
    issue: "GLS tracking numbers must be 8-20 alphanumeric characters"
  }
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCarrier(value: unknown): value is Carrier {
  return typeof value === "string" && carriers.includes(value as Carrier);
}

function isShipmentStatus(value: unknown): value is ShipmentStatus {
  return typeof value === "string" && shipmentStatuses.includes(value as ShipmentStatus);
}

function readSingleString(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }

  return undefined;
}

function parseIsoTimestamp(field: string, value: unknown, details: ErrorDetail[]): Date | undefined {
  const rawValue = readSingleString(value);

  if (rawValue === undefined || rawValue.length === 0) {
    return undefined;
  }

  const parsed = new Date(rawValue);

  if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== rawValue) {
    details.push({ field, issue: "Must be a valid ISO timestamp" });
    return undefined;
  }

  return parsed;
}

function parsePageSize(value: unknown, details: ErrorDetail[]): number {
  const rawValue = readSingleString(value);

  if (rawValue === undefined || rawValue.length === 0) {
    return 25;
  }

  const pageSize = Number(rawValue);

  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    details.push({ field: "page_size", issue: "Must be an integer between 1 and 100" });
    return 25;
  }

  return pageSize;
}

function parseCursor(value: unknown, details: ErrorDetail[]): ShipmentCursor | undefined {
  const rawValue = readSingleString(value);

  if (rawValue === undefined || rawValue.length === 0) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(Buffer.from(rawValue, "base64url").toString("utf8")) as unknown;

    if (!isRecord(parsed) || typeof parsed.last_event_at !== "string" || typeof parsed.id !== "string") {
      throw new Error("Invalid cursor shape");
    }

    const lastEventAt = new Date(parsed.last_event_at);

    if (Number.isNaN(lastEventAt.getTime()) || lastEventAt.toISOString() !== parsed.last_event_at) {
      throw new Error("Invalid cursor timestamp");
    }

    return { lastEventAt, id: parsed.id };
  } catch (error) {
    details.push({ field: "cursor", issue: "Must be a valid shipment cursor" });
    return undefined;
  }
}

export function encodeShipmentCursor(cursor: ShipmentCursor): string {
  return Buffer.from(
    JSON.stringify({ last_event_at: cursor.lastEventAt.toISOString(), id: cursor.id }),
    "utf8"
  ).toString("base64url");
}

export function parseCreateShipmentBody(body: unknown): CreateShipmentInput {
  const details: ErrorDetail[] = [];

  if (!isRecord(body)) {
    throw new ValidationError("Invalid shipment request body", [
      { field: "body", issue: "Must be a JSON object" }
    ]);
  }

  const trackingNumber = readSingleString(body.tracking_number)?.trim();
  const carrier = body.carrier;

  if (!trackingNumber) {
    details.push({ field: "tracking_number", issue: "Must be a non-empty string" });
  }

  if (!isCarrier(carrier)) {
    details.push({ field: "carrier", issue: `Must be one of: ${carriers.join(", ")}` });
  }

  if (body.metadata !== undefined && !isRecord(body.metadata)) {
    details.push({ field: "metadata", issue: "Must be a JSON object" });
  }

  if (details.length > 0) {
    throw new ValidationError("Invalid shipment request body", details);
  }

  const rule = trackingRules[carrier as Carrier];

  if (!rule.pattern.test(trackingNumber ?? "")) {
    throw new ValidationError(`Invalid tracking number format for carrier ${rule.label}`, [
      { field: "tracking_number", issue: rule.issue }
    ]);
  }

  return {
    trackingNumber: trackingNumber ?? "",
    carrier: carrier as Carrier,
    metadata: (body.metadata ?? {}) as JsonObject
  };
}

export function parseListShipmentsQuery(query: unknown): ListShipmentsQuery {
  const details: ErrorDetail[] = [];
  const input = isRecord(query) ? query : {};
  const carrier = readSingleString(input.carrier);
  const status = readSingleString(input.status);
  const parsedCarrier = carrier === undefined ? undefined : carrier;
  const parsedStatus = status === undefined ? undefined : status;

  if (parsedCarrier !== undefined && !isCarrier(parsedCarrier)) {
    details.push({ field: "carrier", issue: `Must be one of: ${carriers.join(", ")}` });
  }

  if (parsedStatus !== undefined && !isShipmentStatus(parsedStatus)) {
    details.push({
      field: "status",
      issue: `Must be one of: ${shipmentStatuses.join(", ")}`
    });
  }

  const pageSize = parsePageSize(input.page_size, details);
  const createdAfter = parseIsoTimestamp("created_after", input.created_after, details);
  const createdBefore = parseIsoTimestamp("created_before", input.created_before, details);
  const cursor = parseCursor(input.cursor, details);

  if (details.length > 0) {
    throw new ValidationError("Invalid shipment filters", details);
  }

  return {
    carrier: parsedCarrier as Carrier | undefined,
    status: parsedStatus as ShipmentStatus | undefined,
    createdAfter,
    createdBefore,
    cursor,
    pageSize
  };
}
