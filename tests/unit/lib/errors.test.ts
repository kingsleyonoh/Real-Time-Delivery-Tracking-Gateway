import { describe, expect, it } from "vitest";
import {
  AppError,
  CarrierError,
  NotFoundError,
  RateLimitError,
  ValidationError
} from "@/lib/errors.js";

describe("application errors", () => {
  it("serializes validation details in the PRD error response shape", () => {
    const error = new ValidationError("Invalid tracking number format", [
      { field: "tracking_number", issue: "Must be alphanumeric" }
    ]);

    expect(error).toBeInstanceOf(AppError);
    expect(error.statusCode).toBe(400);
    expect(error.code).toBe("VALIDATION_ERROR");
    expect(error.toJSON()).toEqual({
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid tracking number format",
        details: [{ field: "tracking_number", issue: "Must be alphanumeric" }]
      }
    });
  });

  it("preserves causes and stable status codes for operational errors", () => {
    const cause = new Error("upstream timed out");
    const error = new CarrierError("DHL request failed", {
      carrier: "dhl",
      statusCode: 503,
      cause,
      details: { trackingNumber: "JD014600006209000000" }
    });

    expect(error.cause).toBe(cause);
    expect(error.statusCode).toBe(503);
    expect(error.code).toBe("CARRIER_ERROR");
    expect(error.details).toEqual({ trackingNumber: "JD014600006209000000" });
  });

  it("creates not found and rate limit errors with stable codes", () => {
    expect(new NotFoundError("Shipment not found").toJSON()).toEqual({
      error: { code: "NOT_FOUND", message: "Shipment not found" }
    });

    const rateLimitError = new RateLimitError("Too many requests", {
      retryAfterMs: 60_000
    });

    expect(rateLimitError.statusCode).toBe(429);
    expect(rateLimitError.code).toBe("RATE_LIMITED");
    expect(rateLimitError.details).toEqual({ retryAfterMs: 60_000 });
  });
});
