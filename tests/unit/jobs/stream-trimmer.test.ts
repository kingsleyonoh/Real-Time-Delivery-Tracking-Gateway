import { describe, expect, it, vi } from "vitest";
import { trimTrackingEventsStream } from "@/jobs/stream-trimmer.js";

describe("Redis tracking event stream trimmer unit behavior", () => {
  it("connects owned clients, parses string replies, and closes the connection", async () => {
    const client = {
      isOpen: false,
      connect: vi.fn().mockResolvedValue(undefined),
      quit: vi.fn().mockResolvedValue(undefined),
      sendCommand: vi.fn().mockResolvedValue("7")
    };

    const result = await trimTrackingEventsStream({
      client,
      streamName: "tracking:events:test",
      maxLength: 10
    });

    expect(client.connect).toHaveBeenCalledOnce();
    expect(client.sendCommand).toHaveBeenCalledWith([
      "XTRIM",
      "tracking:events:test",
      "MAXLEN",
      "10"
    ]);
    expect(client.quit).not.toHaveBeenCalled();
    expect(result.trimmedCount).toBe(7);
  });

  it("parses bigint replies from Redis clients", async () => {
    const client = {
      isOpen: true,
      sendCommand: vi.fn().mockResolvedValue(3n)
    };

    const result = await trimTrackingEventsStream({
      client,
      streamName: "tracking:events:test",
      maxLength: 10
    });

    expect(result.trimmedCount).toBe(3);
  });
});
