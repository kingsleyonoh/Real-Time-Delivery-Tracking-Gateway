import { createClient } from "redis";
import type { Carrier, ShipmentStatus } from "@/db/schema.js";

export const trackingEventsStreamName = "tracking:events";

export type TrackingEventStreamPayload = {
  eventId: string;
  shipmentId: string;
  trackingNumber: string;
  dedupKey: string;
  carrier: Carrier;
  carrierStatus: string;
  normalizedStatus: ShipmentStatus;
  location: string | null;
  description: string | null;
  carrierTimestamp: Date | string;
  receivedAt: Date | string;
};

export type RedisStreamClient = {
  isOpen?: boolean;
  connect?: () => Promise<unknown>;
  quit?: () => Promise<unknown>;
  xAdd: (key: string, id: string, message: Record<string, string>) => Promise<string | null>;
};

export type TrackingEventPublisher = {
  publish: (payload: TrackingEventStreamPayload) => Promise<string | null>;
  close: () => Promise<void>;
};

export type CreateRedisStreamPublisherOptions = {
  client?: RedisStreamClient;
  redisUrl?: string;
  streamName?: string;
};

function serializeDate(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function serializePayload(payload: TrackingEventStreamPayload): string {
  return JSON.stringify({
    ...payload,
    carrierTimestamp: serializeDate(payload.carrierTimestamp),
    receivedAt: serializeDate(payload.receivedAt)
  });
}

export function createRedisStreamPublisher(
  options: CreateRedisStreamPublisherOptions = {}
): TrackingEventPublisher {
  const streamName = options.streamName ?? trackingEventsStreamName;
  const client = options.client ?? createClient({ url: options.redisUrl });
  const ownsClient = options.client === undefined;

  return {
    async publish(payload: TrackingEventStreamPayload): Promise<string | null> {
      if (client.isOpen === false && client.connect) {
        await client.connect();
      }

      return client.xAdd(streamName, "*", { payload: serializePayload(payload) });
    },
    async close(): Promise<void> {
      if (ownsClient && client.isOpen !== false && client.quit) {
        await client.quit();
      }
    }
  };
}
