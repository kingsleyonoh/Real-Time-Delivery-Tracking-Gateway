import { and, gte, isNull, notInArray, sql } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import type { DatabaseClient } from "@/db/client.js";
import { carriers, shipments, trackingEvents, type Carrier, type ShipmentStatus } from "@/db/schema.js";

export type StatsRouteOptions = {
  databaseClient: DatabaseClient;
};

type CarrierStats = Record<
  Carrier,
  {
    active_shipments: number;
    events_today: number;
    error_rate: null;
    errors: null;
  }
>;

const terminalShipmentStatuses: ShipmentStatus[] = ["delivered", "returned"];
const errorRateLimitation =
  "Carrier poll failure counters are not persisted yet; carrier error rates are reported as null.";

function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function emptyCarrierStats(): CarrierStats {
  return Object.fromEntries(
    carriers.map((carrier) => [
      carrier,
      { active_shipments: 0, events_today: 0, error_rate: null, errors: null }
    ])
  ) as CarrierStats;
}

export const registerStatsRoutes: FastifyPluginAsync<StatsRouteOptions> = async (server, options) => {
  server.get("/api/stats", async () => {
    const todayStart = startOfUtcDay(new Date());
    const activeRows = await options.databaseClient.db
      .select({
        carrier: shipments.carrier,
        count: sql<number>`count(*)::int`
      })
      .from(shipments)
      .where(and(isNull(shipments.deletedAt), notInArray(shipments.currentStatus, terminalShipmentStatuses)))
      .groupBy(shipments.carrier);
    const eventRows = await options.databaseClient.db
      .select({
        carrier: trackingEvents.carrier,
        count: sql<number>`count(*)::int`
      })
      .from(trackingEvents)
      .where(gte(trackingEvents.receivedAt, todayStart))
      .groupBy(trackingEvents.carrier);
    const carrierStats = emptyCarrierStats();

    for (const row of activeRows) {
      carrierStats[row.carrier].active_shipments = row.count;
    }

    for (const row of eventRows) {
      carrierStats[row.carrier].events_today = row.count;
    }

    return {
      active_shipments: activeRows.reduce((total, row) => total + row.count, 0),
      events_today: eventRows.reduce((total, row) => total + row.count, 0),
      carrier_stats: carrierStats,
      metrics_limitations: [errorRateLimitation]
    };
  });
};
