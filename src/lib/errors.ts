export type ErrorDetail = {
  field?: string;
  issue?: string;
  [key: string]: unknown;
};

export type ErrorResponse = {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
};

export type AppErrorOptions = {
  code: string;
  statusCode: number;
  details?: unknown;
  cause?: unknown;
};

export class AppError extends Error {
  readonly code: string;
  readonly statusCode: number;
  readonly details?: unknown;

  constructor(message: string, options: AppErrorOptions) {
    super(message, { cause: options.cause });
    this.name = new.target.name;
    this.code = options.code;
    this.statusCode = options.statusCode;
    this.details = options.details;
  }

  toJSON(): ErrorResponse {
    const error: ErrorResponse["error"] = {
      code: this.code,
      message: this.message
    };

    if (this.details !== undefined) {
      error.details = this.details;
    }

    return { error };
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: ErrorDetail[], cause?: unknown) {
    super(message, {
      code: "VALIDATION_ERROR",
      statusCode: 400,
      details,
      cause
    });
  }
}

export class NotFoundError extends AppError {
  constructor(message: string, details?: unknown, cause?: unknown) {
    super(message, {
      code: "NOT_FOUND",
      statusCode: 404,
      details,
      cause
    });
  }
}

export type CarrierErrorOptions = {
  carrier: string;
  statusCode?: number;
  details?: unknown;
  cause?: unknown;
};

export class CarrierError extends AppError {
  readonly carrier: string;

  constructor(message: string, options: CarrierErrorOptions) {
    super(message, {
      code: "CARRIER_ERROR",
      statusCode: options.statusCode ?? 502,
      details: options.details,
      cause: options.cause
    });
    this.carrier = options.carrier;
  }
}

export class RateLimitError extends AppError {
  constructor(message: string, details?: { retryAfterMs?: number }, cause?: unknown) {
    super(message, {
      code: "RATE_LIMITED",
      statusCode: 429,
      details,
      cause
    });
  }
}
