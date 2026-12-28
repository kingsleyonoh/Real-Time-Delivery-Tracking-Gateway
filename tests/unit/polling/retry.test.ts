import { describe, expect, it, vi } from "vitest";
import { withExponentialBackoff } from "@/polling/retry.js";
import { CarrierError, RateLimitError, ValidationError } from "@/lib/errors.js";

describe("withExponentialBackoff", () => {
  it("retries retryable carrier failures and returns a later success", async () => {
    const sleep = vi.fn(async () => undefined);
    const operation = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new RateLimitError("rate limited"))
      .mockRejectedValueOnce(new CarrierError("DHL failed", { carrier: "dhl", statusCode: 503 }))
      .mockResolvedValueOnce("events fetched");

    await expect(withExponentialBackoff(operation, {
      maxRetries: 2,
      baseDelayMs: 25,
      sleep
    })).resolves.toBe("events fetched");

    expect(operation).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenNthCalledWith(1, 25);
    expect(sleep).toHaveBeenNthCalledWith(2, 50);
  });

  it("throws the last retryable error after retry exhaustion", async () => {
    const sleep = vi.fn(async () => undefined);
    const finalError = new CarrierError("DHL still failed", { carrier: "dhl", statusCode: 503 });
    const operation = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new CarrierError("DHL failed", { carrier: "dhl", statusCode: 502 }))
      .mockRejectedValueOnce(finalError);

    await expect(withExponentialBackoff(operation, {
      maxRetries: 1,
      baseDelayMs: 40,
      sleep
    })).rejects.toBe(finalError);

    expect(operation).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(40);
  });

  it("uses caller-supplied retry predicates for non-default errors", async () => {
    const sleep = vi.fn(async () => undefined);
    const operation = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new ValidationError("temporary malformed payload"))
      .mockResolvedValueOnce("recovered");

    await expect(withExponentialBackoff(operation, {
      maxRetries: 1,
      baseDelayMs: 10,
      retryable: (error) => error instanceof ValidationError,
      sleep
    })).resolves.toBe("recovered");

    expect(operation).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(10);
  });

  it("aborts default backoff sleep immediately when signal aborts without retrying again", async () => {
    const controller = new AbortController();
    const operation = vi
      .fn<() => Promise<string>>()
      .mockRejectedValue(new CarrierError("DHL failed", { carrier: "dhl", statusCode: 503 }));

    const startedAt = Date.now();
    const promise = withExponentialBackoff(operation, {
      maxRetries: 3,
      baseDelayMs: 60_000,
      signal: controller.signal
    });

    await new Promise((resolve) => setTimeout(resolve, 10));
    controller.abort(new Error("shutdown"));

    await expect(promise).rejects.toThrow("shutdown");
    expect(Date.now() - startedAt).toBeLessThan(1_000);
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it("aborts custom sleep that ignores signal without issuing further attempts", async () => {
    const controller = new AbortController();
    const operation = vi
      .fn<() => Promise<string>>()
      .mockRejectedValue(new RateLimitError("rate limited"));

    const promise = withExponentialBackoff(operation, {
      maxRetries: 2,
      baseDelayMs: 10,
      sleep: () => new Promise<void>(() => undefined),
      signal: controller.signal
    });

    await new Promise((resolve) => setTimeout(resolve, 10));
    controller.abort(new Error("stopping"));

    await expect(promise).rejects.toThrow("stopping");
    expect(operation).toHaveBeenCalledTimes(1);
  });
});
