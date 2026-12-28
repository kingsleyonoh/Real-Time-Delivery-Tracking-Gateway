import { CarrierError, RateLimitError } from "@/lib/errors.js";

export type SleepFn = (delayMs: number, signal?: AbortSignal) => Promise<void>;
export type RetryablePredicate = (error: unknown, attempt: number) => boolean;

export type ExponentialBackoffOptions = {
  maxRetries: number;
  baseDelayMs: number;
  sleep?: SleepFn;
  retryable?: RetryablePredicate;
  signal?: AbortSignal;
};

export class BackoffAbortedError extends Error {
  constructor(cause?: unknown) {
    super("Backoff retry aborted", cause !== undefined ? { cause } : undefined);
    this.name = "BackoffAbortedError";
  }
}

const defaultSleep: SleepFn = async (delayMs, signal) => {
  if (signal?.aborted) {
    throw createAbortError(signal.reason);
  }

  await new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(createAbortError(signal?.reason));
    };

    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, delayMs);

    signal?.addEventListener("abort", onAbort, { once: true });
  });
};

export async function withExponentialBackoff<T>(
  operation: () => Promise<T>,
  options: ExponentialBackoffOptions
): Promise<T> {
  validateRetryOptions(options);

  const sleep = options.sleep ?? defaultSleep;
  const retryable = options.retryable ?? isDefaultRetryableCarrierError;
  const signal = options.signal;
  let attempt = 0;

  while (true) {
    if (signal?.aborted) {
      throw createAbortError(signal.reason);
    }

    try {
      return await operation();
    } catch (error) {
      if (signal?.aborted) {
        throw error;
      }

      if (attempt >= options.maxRetries || !retryable(error, attempt)) {
        throw error;
      }

      const delayMs = calculateDelayMs(options.baseDelayMs, attempt);
      if (signal) {
        await sleepWithAbort(sleep, delayMs, signal);
      } else {
        await sleep(delayMs);
      }
      attempt += 1;
    }
  }
}

async function sleepWithAbort(sleep: SleepFn, delayMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    throw createAbortError(signal.reason);
  }

  let onAbort: (() => void) | undefined;
  const abortPromise = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(createAbortError(signal.reason));
    signal.addEventListener("abort", onAbort, { once: true });
  });

  try {
    await Promise.race([sleep(delayMs, signal), abortPromise]);
  } finally {
    if (onAbort) {
      signal.removeEventListener("abort", onAbort);
    }
  }
}

function createAbortError(reason?: unknown): Error {
  return reason instanceof Error ? reason : new BackoffAbortedError(reason);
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
