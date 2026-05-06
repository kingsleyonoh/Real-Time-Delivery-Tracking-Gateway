import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startWebSocketHeartbeat, type HeartbeatSocket } from "@/ws/handler.js";

class FakeHeartbeatSocket extends EventEmitter implements HeartbeatSocket {
  ping = vi.fn();
  terminate = vi.fn();
}

describe("WebSocket heartbeat", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("pings live connections and keeps them open when pong is received", () => {
    vi.useFakeTimers();
    const socket = new FakeHeartbeatSocket();
    const cleanup = vi.fn();

    startWebSocketHeartbeat(socket, {
      connectionId: "conn-1",
      intervalMs: 100,
      onStaleConnection: cleanup
    });

    vi.advanceTimersByTime(100);
    socket.emit("pong");
    vi.advanceTimersByTime(100);

    expect(socket.ping).toHaveBeenCalledTimes(2);
    expect(socket.terminate).not.toHaveBeenCalled();
    expect(cleanup).not.toHaveBeenCalled();
  });

  it("terminates and cleans up stale connections when pong is missing", () => {
    vi.useFakeTimers();
    const socket = new FakeHeartbeatSocket();
    const cleanup = vi.fn();

    startWebSocketHeartbeat(socket, {
      connectionId: "conn-2",
      intervalMs: 100,
      onStaleConnection: cleanup
    });

    vi.advanceTimersByTime(100);
    vi.advanceTimersByTime(100);

    expect(socket.terminate).toHaveBeenCalledTimes(1);
    expect(cleanup).toHaveBeenCalledWith("conn-2");
  });
});
