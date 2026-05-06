import { archiveStaleShipments as defaultArchiveStaleShipments } from "./cleanup.js";
import { trimTrackingEventsStream as defaultTrimTrackingEventsStream } from "./stream-trimmer.js";
import type { Database } from "@/db/client.js";

const cleanupIntervalMs = 24 * 60 * 60 * 1000;
const streamTrimIntervalMs = 60 * 60 * 1000;

export type MaintenanceJobLogger = {
  info: (object: Record<string, unknown>, message?: string) => void;
  warn: (object: Record<string, unknown>, message?: string) => void;
  error: (object: Record<string, unknown>, message?: string) => void;
};

export type IntervalRunner = {
  setInterval: (run: () => void, intervalMs: number) => unknown;
  clearInterval: (handle: unknown) => void;
};

export type MaintenanceJobs = {
  start: () => void;
  stop: () => Promise<void>;
};

export type CreateMaintenanceJobsOptions = {
  db?: Database;
  redisUrl?: string;
  staleShipmentDays: number;
  streamMaxLength: number;
  logger: MaintenanceJobLogger;
  intervalRunner?: IntervalRunner;
  archiveStaleShipments?: () => Promise<Record<string, unknown>>;
  trimTrackingEventsStream?: () => Promise<Record<string, unknown>>;
};

type JobState = {
  name: string;
  intervalMs: number;
  run: () => Promise<Record<string, unknown>>;
  running: boolean;
  handle?: unknown;
};

const defaultIntervalRunner: IntervalRunner = {
  setInterval: (run, intervalMs) => setInterval(run, intervalMs),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>)
};

function createJobStates(options: CreateMaintenanceJobsOptions): JobState[] {
  return [
    {
      name: "stale-shipment-cleanup",
      intervalMs: cleanupIntervalMs,
      running: false,
      run: options.archiveStaleShipments ?? (() => {
        if (!options.db) {
          throw new Error("Database client is required for stale shipment cleanup");
        }
        return defaultArchiveStaleShipments(options.db, {
          staleShipmentDays: options.staleShipmentDays
        });
      })
    },
    {
      name: "redis-stream-trimmer",
      intervalMs: streamTrimIntervalMs,
      running: false,
      run: options.trimTrackingEventsStream ?? (() => defaultTrimTrackingEventsStream({
        redisUrl: options.redisUrl,
        maxLength: options.streamMaxLength
      }))
    }
  ];
}

export function createMaintenanceJobs(options: CreateMaintenanceJobsOptions): MaintenanceJobs {
  const intervalRunner = options.intervalRunner ?? defaultIntervalRunner;
  const jobs = createJobStates(options);
  const activeRuns = new Set<Promise<void>>();

  async function runJob(job: JobState): Promise<void> {
    if (job.running) {
      options.logger.warn({ job: job.name }, "Skipping maintenance job because the previous run is still active");
      return;
    }

    job.running = true;
    try {
      const result = await job.run();
      options.logger.info({ job: job.name, ...result }, "Maintenance job completed");
    } catch (error) {
      options.logger.error({ job: job.name, error }, "Maintenance job failed");
    } finally {
      job.running = false;
    }
  }

  function schedule(job: JobState): void {
    job.handle = intervalRunner.setInterval(() => {
      const run = runJob(job).finally(() => activeRuns.delete(run));
      activeRuns.add(run);
    }, job.intervalMs);
  }

  return {
    start(): void {
      for (const job of jobs) {
        schedule(job);
      }
    },
    async stop(): Promise<void> {
      for (const job of jobs) {
        if (job.handle !== undefined) {
          intervalRunner.clearInterval(job.handle);
        }
      }
      await Promise.all(activeRuns);
    }
  };
}
