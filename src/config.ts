import { ValidationError, type ErrorDetail } from "./lib/errors.js";

export const defaultCarrierApiBaseUrls = {
  dhl: "https://api-eu.dhl.com/track/shipments",
  dpd: "https://tracking.dpd.de/rest/plc/en_US",
  gls: "https://gls-group.com/app/service/open/rest/EU/en/rstt001"
} as const;
export const defaultCarrierPollIntervalMs = 60_000;
const dhlApiBaseUrl = defaultCarrierApiBaseUrls.dhl;
const dpdApiBaseUrl = defaultCarrierApiBaseUrls.dpd;
const glsApiBaseUrl = defaultCarrierApiBaseUrls.gls;
const logLevels = ["trace", "debug", "info", "warn", "error", "fatal"] as const;
const nodeEnvironments = ["development", "test", "production"] as const;

export type LogLevel = (typeof logLevels)[number];
export type NodeEnvironment = (typeof nodeEnvironments)[number];

export type AppConfig = {
  server: {
    port: number;
    host: string;
    nodeEnv: NodeEnvironment;
    apiKeys: string[];
    demoMode: boolean;
  };
  database: {
    url: string;
  };
  redis: {
    url: string;
  };
  carriers: {
    dhl: { apiKey: string; apiBaseUrl: string; pollIntervalMs: number };
    dpd: { apiBaseUrl: string; pollIntervalMs: number };
    gls: { apiBaseUrl: string; pollIntervalMs: number };
  };
  polling: {
    enabled: boolean;
    batchSize: number;
  };
  websocket: {
    maxConnections: number;
    heartbeatIntervalMs: number;
  };
  cleanup: {
    staleShipmentDays: number;
    streamMaxLength: number;
  };
  logging: {
    level: LogLevel;
  };
};

function requireEnv(env: NodeJS.ProcessEnv, names: string[]): void {
  const missing = names
    .filter((name) => !env[name]?.trim())
    .map((name) => ({ field: name, issue: "Required" }));

  if (missing.length > 0) {
    throw new ValidationError(`Missing required environment variables: ${missing
      .map((detail) => detail.field)
      .join(", ")}`, missing);
  }
}

function parseInteger(env: NodeJS.ProcessEnv, name: string, defaultValue: number, max = Infinity): number {
  const rawValue = env[name] ?? String(defaultValue);
  const parsedValue = Number.parseInt(rawValue, 10);

  if (!/^\d+$/.test(rawValue) || parsedValue < 1 || parsedValue > max) {
    const range = max === Infinity ? "a positive integer" : `an integer between 1 and ${max}`;
    throw new ValidationError(`${name} must be ${range}`, [{ field: name, issue: `Must be ${range}` }]);
  }

  return parsedValue;
}

function parseBoolean(env: NodeJS.ProcessEnv, name: string, defaultValue: boolean): boolean {
  const rawValue = env[name] ?? String(defaultValue);

  if (rawValue === "true") {
    return true;
  }

  if (rawValue === "false") {
    return false;
  }

  throw new ValidationError(`${name} must be one of: true, false`, [
    { field: name, issue: "Must be one of: true, false" }
  ]);
}

function parseEnum<T extends readonly string[]>(
  env: NodeJS.ProcessEnv,
  name: string,
  values: T,
  defaultValue: T[number]
): T[number] {
  const rawValue = env[name] ?? defaultValue;

  if (!values.includes(rawValue)) {
    throw new ValidationError(`${name} must be one of: ${values.join(", ")}`, [
      { field: name, issue: `Must be one of: ${values.join(", ")}` }
    ]);
  }

  return rawValue;
}

function parseUrl(env: NodeJS.ProcessEnv, name: string, defaultValue: string, protocols: string[]): string {
  const rawValue = env[name] ?? defaultValue;

  try {
    const url = new URL(rawValue);
    if (protocols.includes(url.protocol)) {
      return rawValue;
    }
  } catch {
    // Fall through to validation error with a stable message.
  }

  const protocolLabel = protocols.map((protocol) => `${protocol}//`).join(" or ");
  throw new ValidationError(`${name} must be a valid ${protocolLabel} URL`, [
    { field: name, issue: `Must be a valid ${protocolLabel} URL` }
  ]);
}

function parseApiKeys(env: NodeJS.ProcessEnv): string[] {
  const apiKeys = env.API_KEYS?.split(",").map((apiKey) => apiKey.trim()).filter(Boolean) ?? [];

  if (apiKeys.length === 0) {
    const details: ErrorDetail[] = [{ field: "API_KEYS", issue: "Required" }];
    throw new ValidationError("API_KEYS must include at least one key", details);
  }

  return apiKeys;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  requireEnv(env, ["API_KEYS", "DATABASE_URL"]);

  return {
    server: {
      port: parseInteger(env, "PORT", 3000, 65_535),
      host: env.HOST ?? "0.0.0.0",
      nodeEnv: parseEnum(env, "NODE_ENV", nodeEnvironments, "development"),
      apiKeys: parseApiKeys(env),
      demoMode: parseBoolean(env, "DEMO_MODE", false)
    },
    database: {
      url: parseUrl(env, "DATABASE_URL", env.DATABASE_URL ?? "", ["postgresql:", "postgres:"])
    },
    redis: {
      url: parseUrl(env, "REDIS_URL", "redis://localhost:6379", ["redis:", "rediss:"])
    },
    carriers: {
      dhl: {
        apiKey: env.DHL_API_KEY?.trim() ?? "",
        apiBaseUrl: parseUrl(env, "DHL_API_BASE_URL", dhlApiBaseUrl, ["https:", "http:"]),
        pollIntervalMs: parseInteger(env, "POLL_INTERVAL_DHL_MS", defaultCarrierPollIntervalMs)
      },
      dpd: {
        apiBaseUrl: parseUrl(env, "DPD_API_BASE_URL", dpdApiBaseUrl, ["https:", "http:"]),
        pollIntervalMs: parseInteger(env, "POLL_INTERVAL_DPD_MS", defaultCarrierPollIntervalMs)
      },
      gls: {
        apiBaseUrl: parseUrl(env, "GLS_API_BASE_URL", glsApiBaseUrl, ["https:", "http:"]),
        pollIntervalMs: parseInteger(env, "POLL_INTERVAL_GLS_MS", defaultCarrierPollIntervalMs)
      }
    },
    polling: {
      enabled: parseBoolean(env, "POLLING_ENABLED", false),
      batchSize: parseInteger(env, "POLL_BATCH_SIZE", 10)
    },
    websocket: {
      maxConnections: parseInteger(env, "WS_MAX_CONNECTIONS", 1000),
      heartbeatIntervalMs: parseInteger(env, "WS_HEARTBEAT_INTERVAL_MS", 30_000)
    },
    cleanup: {
      staleShipmentDays: parseInteger(env, "STALE_SHIPMENT_DAYS", 30),
      streamMaxLength: parseInteger(env, "STREAM_MAX_LENGTH", 10_000)
    },
    logging: {
      level: parseEnum(env, "LOG_LEVEL", logLevels, "info")
    }
  };
}
