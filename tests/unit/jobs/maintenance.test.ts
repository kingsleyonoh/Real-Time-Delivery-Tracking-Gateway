import { describe, expect, it, vi } from "vitest";
import { createMaintenanceJobs } from "@/jobs/maintenance.js";

function logger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
  };
}

describe("maintenance job scheduler", () => {
  it("starts cleanup and stream trim intervals with production frequencies", () => {
    const intervals: Array<{ intervalMs: number; run: () => void }> = [];
    const jobs = createMaintenanceJobs({
      archiveStaleShipments: vi.fn().mockResolvedValue({ archivedCount: 0 }),
      trimTrackingEventsStream: vi.fn().mockResolvedValue({ trimmedCount: 0 }),
      staleShipmentDays: 30,
      streamMaxLength: 10_000,
      logger: logger(),
      intervalRunner: {
        setInterval: (run, intervalMs) => {
          intervals.push({ run, intervalMs });
          return intervalMs;
        },
        clearInterval: vi.fn()
      }
    });

    jobs.start();

    expect(intervals.map((interval) => interval.intervalMs)).toEqual([
      24 * 60 * 60 * 1000,
      60 * 60 * 1000
    ]);

    jobs.stop();
  });

  it("skips a job tick while the previous tick is still running", async () => {
    const log = logger();
    let finishCleanup!: () => void;
    const archiveStaleShipments = vi.fn(
      () => new Promise<{ archivedCount: number }>((resolve) => {
        finishCleanup = () => resolve({ archivedCount: 1 });
      })
    );
    const intervals: Array<() => void> = [];
    const jobs = createMaintenanceJobs({
      archiveStaleShipments,
      trimTrackingEventsStream: vi.fn().mockResolvedValue({ trimmedCount: 0 }),
      staleShipmentDays: 30,
      streamMaxLength: 10_000,
      logger: log,
      intervalRunner: {
        setInterval: (run) => {
          intervals.push(run);
          return run;
        },
        clearInterval: vi.fn()
      }
    });

    jobs.start();
    intervals[0]?.();
    intervals[0]?.();
    finishCleanup();
    await jobs.stop();

    expect(archiveStaleShipments).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ job: "stale-shipment-cleanup" }),
      "Skipping maintenance job because the previous run is still active"
    );
  });
});
