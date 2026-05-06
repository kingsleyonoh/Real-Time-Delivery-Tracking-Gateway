import Fastify from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { registerErrorHandler } from "@/api/middleware/error-handler.js";
import { createRateLimitMiddleware } from "@/api/middleware/rate-limit.js";

describe("rate limit middleware", () => {
  let server: ReturnType<typeof Fastify> | undefined;
  let now = 1_000;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = undefined;
    }
    now = 1_000;
  });

  async function buildRateLimitTestServer(): Promise<ReturnType<typeof Fastify>> {
    server = Fastify({ logger: false });
    registerErrorHandler(server);
    await server.register(createRateLimitMiddleware({
      limits: { GET: 2, POST: 1, DELETE: 1 },
      now: () => now,
      windowMs: 60_000,
      publicRoutes: []
    }));
    server.get("/api/limited", async () => ({ method: "GET" }));
    server.post("/api/limited", async () => ({ method: "POST" }));
    server.delete("/api/limited", async () => ({ method: "DELETE" }));
    return server;
  }

  it("allows requests up to the configured method limit", async () => {
    const app = await buildRateLimitTestServer();

    const first = await app.inject({ method: "GET", url: "/api/limited" });
    const second = await app.inject({ method: "GET", url: "/api/limited" });

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
  });

  it("rejects requests after the configured method limit is exceeded", async () => {
    const app = await buildRateLimitTestServer();

    await app.inject({ method: "GET", url: "/api/limited" });
    await app.inject({ method: "GET", url: "/api/limited" });
    const limited = await app.inject({ method: "GET", url: "/api/limited" });

    expect(limited.statusCode).toBe(429);
    expect(limited.headers["retry-after"]).toBe("60");
    expect(limited.json()).toEqual({
      error: {
        code: "RATE_LIMITED",
        message: "Rate limit exceeded",
        details: { retryAfterMs: 60_000 }
      }
    });
  });

  it("tracks limits separately per HTTP method", async () => {
    const app = await buildRateLimitTestServer();

    const firstPost = await app.inject({ method: "POST", url: "/api/limited" });
    const limitedPost = await app.inject({ method: "POST", url: "/api/limited" });
    const firstDelete = await app.inject({ method: "DELETE", url: "/api/limited" });
    const limitedDelete = await app.inject({ method: "DELETE", url: "/api/limited" });

    expect(firstPost.statusCode).toBe(200);
    expect(limitedPost.statusCode).toBe(429);
    expect(firstDelete.statusCode).toBe(200);
    expect(limitedDelete.statusCode).toBe(429);
  });

  it("starts a new window after the rate limit window expires", async () => {
    const app = await buildRateLimitTestServer();

    await app.inject({ method: "GET", url: "/api/limited" });
    await app.inject({ method: "GET", url: "/api/limited" });
    now += 60_000;
    const response = await app.inject({ method: "GET", url: "/api/limited" });

    expect(response.statusCode).toBe(200);
  });
});
