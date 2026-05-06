import Fastify from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { registerErrorHandler } from "@/api/middleware/error-handler.js";
import { AppError, ValidationError } from "@/lib/errors.js";

describe("centralized error handler", () => {
  let server: ReturnType<typeof Fastify> | undefined;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = undefined;
    }
  });

  function buildErrorTestServer(): ReturnType<typeof Fastify> {
    server = Fastify({ logger: false });
    registerErrorHandler(server);
    return server;
  }

  it("formats validation errors with PRD error shape and details", async () => {
    const app = buildErrorTestServer();
    app.get("/validation", async () => {
      throw new ValidationError("Invalid tracking number format for carrier DHL", [
        { field: "tracking_number", issue: "Must be 10-39 alphanumeric characters" }
      ]);
    });

    const response = await app.inject({ method: "GET", url: "/validation" });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid tracking number format for carrier DHL",
        details: [
          { field: "tracking_number", issue: "Must be 10-39 alphanumeric characters" }
        ]
      }
    });
  });

  it("formats application errors with status code and details", async () => {
    const app = buildErrorTestServer();
    app.get("/application", async () => {
      throw new AppError("Too many requests", {
        code: "RATE_LIMITED",
        statusCode: 429,
        details: { retryAfterMs: 60_000 }
      });
    });

    const response = await app.inject({ method: "GET", url: "/application" });

    expect(response.statusCode).toBe(429);
    expect(response.json()).toEqual({
      error: {
        code: "RATE_LIMITED",
        message: "Too many requests",
        details: { retryAfterMs: 60_000 }
      }
    });
  });

  it("sanitizes unknown errors without leaking implementation details", async () => {
    const app = buildErrorTestServer();
    app.get("/unknown", async () => {
      throw new Error("database password is invalid");
    });

    const response = await app.inject({ method: "GET", url: "/unknown" });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "Internal server error"
      }
    });
  });
});
