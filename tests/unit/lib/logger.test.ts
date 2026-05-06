import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { createLogger } from "@/lib/logger.js";

function createMemoryStream(): { stream: Writable; lines: string[] } {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      lines.push(chunk.toString("utf8"));
      callback();
    }
  });

  return { stream, lines };
}

describe("structured logger", () => {
  it("writes structured JSON at the configured env log level", () => {
    const { stream, lines } = createMemoryStream();
    const logger = createLogger({ env: { LOG_LEVEL: "debug" }, stream });

    logger.debug({ carrier: "dhl", trackingNumber: "JD014600006209000000" }, "carrier poll");

    const entry = JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
    expect(entry.level).toBe(20);
    expect(entry.msg).toBe("carrier poll");
    expect(entry.carrier).toBe("dhl");
    expect(entry.trackingNumber).toBe("JD014600006209000000");
  });

  it("redacts known secret fields before writing logs", () => {
    const { stream, lines } = createMemoryStream();
    const logger = createLogger({ env: { LOG_LEVEL: "info" }, stream });

    logger.info(
      {
        apiKey: "live-api-key",
        DHL_API_KEY: "live-dhl-key",
        headers: { authorization: "Bearer live-token" },
        trackingNumber: "JD014600006209000000"
      },
      "request context"
    );

    const serialized = lines.join("");
    expect(serialized).not.toContain("live-api-key");
    expect(serialized).not.toContain("live-dhl-key");
    expect(serialized).not.toContain("live-token");
    expect(serialized).toContain("[Redacted]");
    expect(serialized).toContain("JD014600006209000000");
  });
});
