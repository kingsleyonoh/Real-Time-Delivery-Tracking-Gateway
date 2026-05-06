import { describe, expect, it, vi } from "vitest";
import { PollCycleScheduler } from "@/polling/scheduler.js";

describe("PollCycleScheduler", () => {
  it("skips a cycle when the previous cycle is still running", async () => {
    const logger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn()
    };
    let releaseCycle: (value: string) => void = () => undefined;
    const scheduler = new PollCycleScheduler({ carrier: "dhl", logger });

    const firstRun = scheduler.run(async () => {
      return await new Promise<string>((resolve) => {
        releaseCycle = resolve;
      });
    });

    const skippedRun = await scheduler.run(async () => "stacked");

    expect(skippedRun).toMatchObject({
      status: "skipped",
      carrier: "dhl",
      reason: "cycle_already_running"
    });
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ carrier: "dhl", reason: "cycle_already_running" }),
      "Skipping poll cycle because the previous cycle is still running"
    );

    releaseCycle("done");
    await expect(firstRun).resolves.toMatchObject({
      status: "completed",
      carrier: "dhl",
      value: "done"
    });
  });

  it("releases the running guard after a failed cycle", async () => {
    const logger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn()
    };
    const scheduler = new PollCycleScheduler({ carrier: "dpd", logger });
    const cycleError = new Error("carrier batch failed");

    const failedRun = await scheduler.run(async () => {
      throw cycleError;
    });
    const nextRun = await scheduler.run(async () => "recovered");

    expect(failedRun).toMatchObject({
      status: "failed",
      carrier: "dpd",
      error: cycleError
    });
    expect(nextRun).toMatchObject({
      status: "completed",
      carrier: "dpd",
      value: "recovered"
    });
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ carrier: "dpd", error: cycleError }),
      "Poll cycle failed"
    );
  });
});
