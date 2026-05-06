import { and, inArray, isNull, lte } from "drizzle-orm";
import type { Database } from "@/db/client.js";
import { shipments } from "@/db/schema.js";

const terminalStatuses = ["delivered", "returned"] as const;
const dayInMilliseconds = 24 * 60 * 60 * 1000;

export type ArchiveStaleShipmentsOptions = {
  staleShipmentDays: number;
  now?: Date;
};

export type ArchiveStaleShipmentsResult = {
  archivedCount: number;
  archivedAt: Date;
  cutoff: Date;
};

export async function archiveStaleShipments(
  db: Database,
  options: ArchiveStaleShipmentsOptions
): Promise<ArchiveStaleShipmentsResult> {
  const archivedAt = options.now ?? new Date();
  const cutoff = new Date(
    archivedAt.getTime() - options.staleShipmentDays * dayInMilliseconds
  );
  const archivedRows = await db
    .update(shipments)
    .set({ deletedAt: archivedAt, updatedAt: archivedAt })
    .where(
      and(
        isNull(shipments.deletedAt),
        inArray(shipments.currentStatus, terminalStatuses),
        lte(shipments.lastEventAt, cutoff)
      )
    )
    .returning({ id: shipments.id });

  return {
    archivedCount: archivedRows.length,
    archivedAt,
    cutoff
  };
}
