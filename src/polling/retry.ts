import { CarrierError, RateLimitError } from "@/lib/errors.js";

export type SleepFn = (delayMs: number) => Promise<void>;
export type RetryablePredicate = (error: unknown, attempt: number) => boolean;

export type ExponentialBackoffOptions = {
  maxRetries: number;
  baseDelayMs: number;
  sleep?: SleepFn;
  retryable?: RetryablePredicate;
};

const defaultSleep: SleepFn = async (delayMs) => {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, delayMs);
  });
};

export async function withExponentialBackoff<T>(
  operation: () => Promise<T>,
  options: ExponentialBackoffOptions
): Promise<T> {
  validateRetryOptions(options);

  const sleep = options.sleep ?? defaultSleep;
  const retryable = options.retryable ?? isDefaultRetryableCarrierError;
  let attempt = 0;

  while (true) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= options.maxRetries || !retryable(error, attempt)) {
        throw error;
      }

      await sleep(calculateDelayMs(options.baseDelayMs, attempt));
      attempt += 1;
    }
  }
}

function isDefaultRetryableCarrierError(error: unknown): boolean {
  return error instanceof RateLimitError || error instanceof CarrierError;
}

function calculateDelayMs(baseDelayMs: number, attempt: number): number {
  return baseDelayMs * 2 ** attempt;
}

function validateRetryOptions(options: ExponentialBackoffOptions): void {
  if (!Number.isInteger(options.maxRetries) || options.maxRetries < 0) {
    throw new RangeError("maxRetries must be a non-negative integer");
  }

  if (!Number.isFinite(options.baseDelayMs) || options.baseDelayMs < 0) {
    throw new RangeError("baseDelayMs must be a non-negative number");
  }
}
