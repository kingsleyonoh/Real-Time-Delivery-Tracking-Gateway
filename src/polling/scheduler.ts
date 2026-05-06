import { logger as defaultLogger } from "@/lib/logger.js";
import type { Carrier } from "@/adapters/types.js";

type PollCycleLogger = {
  info: (data: Record<string, unknown>, message: string) => void;
  warn: (data: Record<string, unknown>, message: string) => void;
  error: (data: Record<string, unknown>, message: string) => void;
};

type PollCycleSchedulerOptions = {
  carrier: Carrier;
  logger?: PollCycleLogger;
  now?: () => Date;
};

type PollCycleBaseResult = {
  carrier: Carrier;
  startedAt: Date;
  finishedAt: Date;
  durationMs: number;
};

export type PollCycleCompletedResult<T> = PollCycleBaseResult & {
  status: "completed";
  value: T;
};

export type PollCycleFailedResult = PollCycleBaseResult & {
  status: "failed";
  error: unknown;
};

export type PollCycleSkippedResult = {
  status: "skipped";
  carrier: Carrier;
  reason: "cycle_already_running";
  skippedAt: Date;
};

export type PollCycleResult<T> =
  | PollCycleCompletedResult<T>
  | PollCycleFailedResult
  | PollCycleSkippedResult;

export class PollCycleScheduler {
  private readonly carrier: Carrier;
  private readonly logger: PollCycleLogger;
  private readonly now: () => Date;
  private running = false;

  constructor(options: PollCycleSchedulerOptions) {
    this.carrier = options.carrier;
    this.logger = options.logger ?? defaultLogger;
    this.now = options.now ?? (() => new Date());
  }

  async run<T>(cycle: () => Promise<T>): Promise<PollCycleResult<T>> {
    if (this.running) {
      const skippedAt = this.now();
      const result: PollCycleSkippedResult = {
        status: "skipped",
        carrier: this.carrier,
        reason: "cycle_already_running",
        skippedAt
      };

      this.logger.warn(
        { carrier: this.carrier, reason: result.reason, skippedAt: skippedAt.toISOString() },
        "Skipping poll cycle because the previous cycle is still running"
      );
      return result;
    }

    this.running = true;
    const startedAt = this.now();

    try {
      const value = await cycle();
      const finishedAt = this.now();
      const result: PollCycleCompletedResult<T> = {
        status: "completed",
        carrier: this.carrier,
        startedAt,
        finishedAt,
        durationMs: finishedAt.getTime() - startedAt.getTime(),
        value
      };

      this.logger.info(
        { carrier: this.carrier, durationMs: result.durationMs },
        "Poll cycle completed"
      );
      return result;
    } catch (error) {
      const finishedAt = this.now();
      const result: PollCycleFailedResult = {
        status: "failed",
        carrier: this.carrier,
        startedAt,
        finishedAt,
        durationMs: finishedAt.getTime() - startedAt.getTime(),
        error
      };

      this.logger.error(
        { carrier: this.carrier, durationMs: result.durationMs, error },
        "Poll cycle failed"
      );
      return result;
    } finally {
      this.running = false;
    }
  }
}
