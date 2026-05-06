import { describe, expect, it } from "vitest";
import { parseWebSocketMessage } from "@/ws/handler.js";

describe("WebSocket client message validation", () => {
  it("accepts a valid subscribe message and deduplicates tracking numbers", () => {
    const message = parseWebSocketMessage(JSON.stringify({
      action: "subscribe",
      tracking_numbers: ["DHL123", "DHL123", "GLS456"]
    }));

    expect(message).toEqual({
      action: "subscribe",
      trackingNumbers: ["DHL123", "GLS456"]
    });
  });

  it("rejects malformed JSON", () => {
    expect(() => parseWebSocketMessage("{")).toThrow("WebSocket message must be valid JSON");
  });

  it("rejects unsupported actions", () => {
    expect(() => parseWebSocketMessage(JSON.stringify({
      action: "listen",
      tracking_numbers: ["DHL123"]
    }))).toThrow("action must be one of: subscribe, unsubscribe");
  });

  it("rejects an empty tracking number list", () => {
    expect(() => parseWebSocketMessage(JSON.stringify({
      action: "unsubscribe",
      tracking_numbers: []
    }))).toThrow("tracking_numbers must include at least one tracking number");
  });

  it("rejects non-string tracking numbers", () => {
    expect(() => parseWebSocketMessage(JSON.stringify({
      action: "subscribe",
      tracking_numbers: ["DHL123", 42]
    }))).toThrow("tracking_numbers must contain only non-empty strings");
  });
});
