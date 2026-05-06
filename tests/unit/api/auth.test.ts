import Fastify from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { createApiKeyAuthMiddleware } from "@/api/middleware/auth.js";
import { registerErrorHandler } from "@/api/middleware/error-handler.js";

describe("API key auth middleware", () => {
  let server: ReturnType<typeof Fastify> | undefined;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = undefined;
    }
  });

  async function buildAuthTestServer(): Promise<ReturnType<typeof Fastify>> {
    server = Fastify({ logger: false });
    registerErrorHandler(server);
    await server.register(createApiKeyAuthMiddleware({
      apiKeys: ["dev-key-1"],
      publicRoutes: [{ method: "GET", path: "/api/health" }]
    }));
    server.get("/api/health", async () => ({ status: "ok" }));
    server.get("/api/protected", async () => ({ ok: true }));
    return server;
  }

  it("allows configured API keys on protected REST routes", async () => {
    const app = await buildAuthTestServer();

    const response = await app.inject({
      method: "GET",
      url: "/api/protected",
      headers: { "x-api-key": "dev-key-1" }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
  });

  it("rejects missing API keys on protected REST routes", async () => {
    const app = await buildAuthTestServer();

    const response = await app.inject({ method: "GET", url: "/api/protected" });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      error: {
        code: "UNAUTHORIZED",
        message: "Missing API key"
      }
    });
  });

  it("rejects invalid API keys on protected REST routes", async () => {
    const app = await buildAuthTestServer();

    const response = await app.inject({
      method: "GET",
      url: "/api/protected",
      headers: { "x-api-key": "wrong-key" }
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      error: {
        code: "UNAUTHORIZED",
        message: "Invalid API key"
      }
    });
  });

  it("leaves health public without an API key", async () => {
    const app = await buildAuthTestServer();

    const response = await app.inject({ method: "GET", url: "/api/health" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok" });
  });
});
