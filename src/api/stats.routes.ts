import { and, gte, isNull, notInArray, sql } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import type { DatabaseClient } from "@/db/client.js";
import {
  carrierConfigs,
  carriers,
  shipments,
  trackingEvents,
  type Carrier,
  type ShipmentStatus
} from "@/db/schema.js";

export type StatsRouteOptions = {
  databaseClient: DatabaseClient;
};

type CarrierStats = Record<
  Carrier,
  {
    active_shipments: number;
    events_today: number;
    poll_attempts: number;
    errors: number;
    error_rate: number | null;
    last_polled_at: string | null;
    last_error_at: string | null;
  }
>;

const terminalShipmentStatuses: ShipmentStatus[] = ["delivered", "returned"];

function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function emptyCarrierStats(): CarrierStats {
  return Object.fromEntries(
    carriers.map((carrier) => [
      carrier,
      {
        active_shipments: 0,
        events_today: 0,
        poll_attempts: 0,
        errors: 0,
        error_rate: null,
        last_polled_at: null,
        last_error_at: null
      }
    ])
  ) as CarrierStats;
}

export const registerStatsRoutes: FastifyPluginAsync<StatsRouteOptions> = async (server, options) => {
  server.get("/api/stats", async () => {
    const todayStart = startOfUtcDay(new Date());
    const [activeRows, eventRows, carrierRows] = await Promise.all([
      options.databaseClient.db
        .select({
          carrier: shipments.carrier,
          count: sql<number>`count(*)::int`
        })
        .from(shipments)
        .where(and(isNull(shipments.deletedAt), notInArray(shipments.currentStatus, terminalShipmentStatuses)))
        .groupBy(shipments.carrier),
      options.databaseClient.db
        .select({
          carrier: trackingEvents.carrier,
          count: sql<number>`count(*)::int`
        })
        .from(trackingEvents)
        .where(gte(trackingEvents.receivedAt, todayStart))
        .groupBy(trackingEvents.carrier),
      options.databaseClient.db
        .select({
          carrier: carrierConfigs.carrier,
          pollAttempts: carrierConfigs.pollAttempts,
          pollErrors: carrierConfigs.pollErrors,
          lastPolledAt: carrierConfigs.lastPolledAt,
          lastErrorAt: carrierConfigs.lastErrorAt
        })
        .from(carrierConfigs)
    ]);
    const carrierStats = emptyCarrierStats();

    for (const row of activeRows) {
      carrierStats[row.carrier].active_shipments = row.count;
    }

    for (const row of eventRows) {
      carrierStats[row.carrier].events_today = row.count;
    }

    for (const row of carrierRows) {
      const stats = carrierStats[row.carrier];
      stats.poll_attempts = row.pollAttempts;
      stats.errors = row.pollErrors;
      stats.error_rate = row.pollAttempts > 0
        ? Number((row.pollErrors / row.pollAttempts).toFixed(4))
        : null;
      stats.last_polled_at = row.lastPolledAt ? row.lastPolledAt.toISOString() : null;
      stats.last_error_at = row.lastErrorAt ? row.lastErrorAt.toISOString() : null;
    }

    return {
      active_shipments: activeRows.reduce((total, row) => total + row.count, 0),
      events_today: eventRows.reduce((total, row) => total + row.count, 0),
      carrier_stats: carrierStats,
      metrics_limitations: []
    };
  });
};
