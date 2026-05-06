import { and, eq, isNull, lt, or } from "drizzle-orm";
import type { Database } from "@/db/client.js";
import {
  shipments,
  trackingEvents,
  type Carrier,
  type JsonObject,
  type ShipmentStatus
} from "@/db/schema.js";
import { logger as defaultLogger } from "@/lib/logger.js";
import {
  createRedisStreamPublisher,
  type TrackingEventPublisher,
  type TrackingEventStreamPayload
} from "./stream.js";

export type ProcessTrackingEventInput = {
  shipmentId: string;
  trackingNumber: string;
  carrier: Carrier;
  carrierStatus: string;
  normalizedStatus: ShipmentStatus;
  location: string | null;
  description: string | null;
  carrierTimestamp: Date;
  dedupKey: string;
  rawPayload?: JsonObject;
};

export type ProcessTrackingEventResult = {
  outcome: "processed" | "duplicate" | "failed";
  eventId?: string;
  dedupKey?: string;
  projectionUpdated: boolean;
  published: boolean;
  streamMessageId?: string | null;
  error?: unknown;
};

export type EventProcessorLogger = {
  info: (object: Record<string, unknown>, message?: string) => void;
  warn: (object: Record<string, unknown>, message?: string) => void;
  error: (object: Record<string, unknown>, message?: string) => void;
};

export type CreateEventProcessorOptions = {
  db: Database;
  publisher: Pick<TrackingEventPublisher, "publish">;
  logger?: EventProcessorLogger;
};

export type EventProcessor = {
  process: (event: ProcessTrackingEventInput) => Promise<ProcessTrackingEventResult>;
};

function fallbackRawPayload(event: ProcessTrackingEventInput): JsonObject {
  return {
    carrier: event.carrier,
    trackingNumber: event.trackingNumber,
    carrierStatus: event.carrierStatus,
    description: event.description,
    location: event.location,
    carrierTimestamp: event.carrierTimestamp.toISOString()
  };
}

function createStreamPayload(
  event: ProcessTrackingEventInput,
  inserted: { id: string; receivedAt: Date | null }
): TrackingEventStreamPayload {
  return {
    eventId: inserted.id,
    shipmentId: event.shipmentId,
    trackingNumber: event.trackingNumber,
    dedupKey: event.dedupKey,
    carrier: event.carrier,
    carrierStatus: event.carrierStatus,
    normalizedStatus: event.normalizedStatus,
    location: event.location,
    description: event.description,
    carrierTimestamp: event.carrierTimestamp,
    receivedAt: inserted.receivedAt ?? new Date()
  };
}

function logContext(event: ProcessTrackingEventInput): Record<string, unknown> {
  return {
    shipmentId: event.shipmentId,
    trackingNumber: event.trackingNumber,
    carrier: event.carrier,
    dedupKey: event.dedupKey
  };
}

export function createEventProcessor(options: CreateEventProcessorOptions): EventProcessor {
  const log = options.logger ?? defaultLogger;

  return {
    async process(event: ProcessTrackingEventInput): Promise<ProcessTrackingEventResult> {
      const existing = await options.db
        .select({ id: trackingEvents.id })
        .from(trackingEvents)
        .where(eq(trackingEvents.dedupKey, event.dedupKey))
        .limit(1);

      if (existing.length > 0) {
        log.info(logContext(event), "Duplicate tracking event discarded");
        return {
          outcome: "duplicate",
          dedupKey: event.dedupKey,
          projectionUpdated: false,
          published: false
        };
      }

      let inserted: { id: string; receivedAt: Date | null } | undefined;
      let projectionUpdated = false;

      try {
        [inserted] = await options.db
          .insert(trackingEvents)
          .values({
            shipmentId: event.shipmentId,
            dedupKey: event.dedupKey,
            carrier: event.carrier,
            carrierStatus: event.carrierStatus,
            normalizedStatus: event.normalizedStatus,
            location: event.location,
            description: event.description,
            carrierTimestamp: event.carrierTimestamp,
            rawPayload: event.rawPayload ?? fallbackRawPayload(event)
          })
          .onConflictDoNothing()
          .returning({ id: trackingEvents.id, receivedAt: trackingEvents.receivedAt });

        if (!inserted) {
          log.info(logContext(event), "Duplicate tracking event discarded after insert conflict");
          return {
            outcome: "duplicate",
            dedupKey: event.dedupKey,
            projectionUpdated: false,
            published: false
          };
        }

        const updatedRows = await options.db
          .update(shipments)
          .set({
            currentStatus: event.normalizedStatus,
            lastEventAt: event.carrierTimestamp,
            updatedAt: new Date()
          })
          .where(
            and(
              eq(shipments.id, event.shipmentId),
              or(isNull(shipments.lastEventAt), lt(shipments.lastEventAt, event.carrierTimestamp))
            )
          )
          .returning({ id: shipments.id });
        projectionUpdated = updatedRows.length > 0;
      } catch (error) {
        log.error({ ...logContext(event), error }, "Tracking event database write failed");
        return {
          outcome: "failed",
          dedupKey: event.dedupKey,
          eventId: inserted?.id,
          projectionUpdated,
          published: false,
          error
        };
      }

      try {
        const streamMessageId = await options.publisher.publish(createStreamPayload(event, inserted));
        return {
          outcome: "processed",
          eventId: inserted.id,
          dedupKey: event.dedupKey,
          projectionUpdated,
          published: true,
          streamMessageId
        };
      } catch (error) {
        log.error({ ...logContext(event), error }, "Tracking event Redis publish failed");
        return {
          outcome: "processed",
          eventId: inserted.id,
          dedupKey: event.dedupKey,
          projectionUpdated,
          published: false,
          error
        };
      }
    }
  };
}

export function createDefaultEventProcessor(db: Database, redisUrl?: string): EventProcessor {
  return createEventProcessor({
    db,
    publisher: createRedisStreamPublisher({ redisUrl }),
    logger: defaultLogger
  });
}
