import pino, { type DestinationStream, type Logger, type LoggerOptions } from "pino";

const defaultLogLevel = "info";

const secretRedactionPaths = [
  "apiKey",
  "api_key",
  "API_KEYS",
  "DHL_API_KEY",
  "authorization",
  "Authorization",
  "token",
  "secret",
  "password",
  "headers.authorization",
  "headers.Authorization"
];

export type CreateLoggerOptions = {
  env?: NodeJS.ProcessEnv;
  level?: string;
  stream?: DestinationStream;
};

function resolveLogLevel(options: CreateLoggerOptions): string {
  return options.level ?? options.env?.LOG_LEVEL ?? defaultLogLevel;
}

function createLoggerOptions(options: CreateLoggerOptions): LoggerOptions {
  return {
    level: resolveLogLevel(options),
    base: undefined,
    redact: {
      paths: secretRedactionPaths,
      censor: "[Redacted]",
      remove: false
    },
    timestamp: pino.stdTimeFunctions.isoTime
  };
}

export function createLogger(options: CreateLoggerOptions = {}): Logger {
  if (options.stream) {
    return pino(createLoggerOptions(options), options.stream);
  }

  return pino(createLoggerOptions(options));
}

export const logger = createLogger({ env: process.env });
