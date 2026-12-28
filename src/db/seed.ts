import { pathToFileURL } from "node:url";
import {
  defaultCarrierApiBaseUrls,
  defaultCarrierPollIntervalMs,
  type AppConfig
} from "@/config.js";
import { closeDatabaseClient, createDatabaseClient, type Database } from "./client.js";
import { carrierConfigs, type Carrier } from "./schema.js";

export type CarrierSeedRow = {
  carrier: Carrier;
  pollIntervalMs: number;
  maxRetries: number;
  backoffBaseMs: number;
  enabled: boolean;
  apiBaseUrl: string;
};

export type SeedCarrierConfigsLogger = {
  info: (object: Record<string, unknown>, message?: string) => void;
};

export type SeedCarrierConfigsOptions = {
  carriers?: Partial<AppConfig["carriers"]>;
  enableCarriers?: boolean;
  logger?: SeedCarrierConfigsLogger;
};

export type SeedCarrierConfigsResult = {
  inserted: Carrier[];
  skipped: Carrier[];
  carriers: Array<{ carrier: Carrier; enabled: boolean }>;
};

const defaultMaxRetries = 3;
const defaultBackoffBaseMs = 1_000;

function hasNonEmptyKey(value: string | undefined): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

export function buildDefaultCarrierSeedRows(
  options: Pick<SeedCarrierConfigsOptions, "carriers" | "enableCarriers"> = {}
): CarrierSeedRow[] {
  const enableCarriers = options.enableCarriers ?? false;
  const dhlConfig = options.carriers?.dhl;
  const dpdConfig = options.carriers?.dpd;
  const glsConfig = options.carriers?.gls;

  return [
    {
      carrier: "dhl",
      pollIntervalMs: dhlConfig?.pollIntervalMs ?? defaultCarrierPollIntervalMs,
      maxRetries: defaultMaxRetries,
      backoffBaseMs: defaultBackoffBaseMs,
      enabled: enableCarriers && hasNonEmptyKey(dhlConfig?.apiKey),
      apiBaseUrl: dhlConfig?.apiBaseUrl ?? defaultCarrierApiBaseUrls.dhl
    },
    {
      carrier: "dpd",
      pollIntervalMs: dpdConfig?.pollIntervalMs ?? defaultCarrierPollIntervalMs,
      maxRetries: defaultMaxRetries,
      backoffBaseMs: defaultBackoffBaseMs,
      enabled: enableCarriers,
      apiBaseUrl: dpdConfig?.apiBaseUrl ?? defaultCarrierApiBaseUrls.dpd
    },
    {
      carrier: "gls",
      pollIntervalMs: glsConfig?.pollIntervalMs ?? defaultCarrierPollIntervalMs,
      maxRetries: defaultMaxRetries,
      backoffBaseMs: defaultBackoffBaseMs,
      enabled: enableCarriers,
      apiBaseUrl: glsConfig?.apiBaseUrl ?? defaultCarrierApiBaseUrls.gls
    }
  ];
}

export async function seedCarrierConfigs(
  db: Database,
  options: SeedCarrierConfigsOptions = {}
): Promise<SeedCarrierConfigsResult> {
  const rows = buildDefaultCarrierSeedRows(options);
  const insertedRows = await db
    .insert(carrierConfigs)
    .values(rows)
    .onConflictDoNothing({ target: carrierConfigs.carrier })
    .returning({ carrier: carrierConfigs.carrier });

  const insertedSet = new Set(insertedRows.map((row) => row.carrier));
  const inserted = rows.filter((row) => insertedSet.has(row.carrier)).map((row) => row.carrier);
  const skipped = rows.filter((row) => !insertedSet.has(row.carrier)).map((row) => row.carrier);
  const result: SeedCarrierConfigsResult = {
    inserted,
    skipped,
    carriers: rows.map((row) => ({ carrier: row.carrier, enabled: row.enabled }))
  };

  options.logger?.info(
    { inserted, skipped, enableCarriers: options.enableCarriers ?? false },
    "Carrier configs seed completed"
  );

  return result;
}

function parseSeedInteger(rawValue: string | undefined, fallback: number): number {
  if (!rawValue || !/^\d+$/.test(rawValue)) {
    return fallback;
  }
  const parsed = Number.parseInt(rawValue, 10);
  return parsed >= 1 ? parsed : fallback;
}

export function loadSeedOptionsFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  argv: string[] = []
): SeedCarrierConfigsOptions {
  const enableCarriers = argv.includes("--enable") || env.CARRIER_SEED_ENABLED === "true";

  return {
    enableCarriers,
    carriers: {
      dhl: {
        apiKey: env.DHL_API_KEY?.trim() ?? "",
        apiBaseUrl: env.DHL_API_BASE_URL?.trim() || defaultCarrierApiBaseUrls.dhl,
        pollIntervalMs: parseSeedInteger(env.POLL_INTERVAL_DHL_MS, defaultCarrierPollIntervalMs)
      },
      dpd: {
        apiBaseUrl: env.DPD_API_BASE_URL?.trim() || defaultCarrierApiBaseUrls.dpd,
        pollIntervalMs: parseSeedInteger(env.POLL_INTERVAL_DPD_MS, defaultCarrierPollIntervalMs)
      },
      gls: {
        apiBaseUrl: env.GLS_API_BASE_URL?.trim() || defaultCarrierApiBaseUrls.gls,
        pollIntervalMs: parseSeedInteger(env.POLL_INTERVAL_GLS_MS, defaultCarrierPollIntervalMs)
      }
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const databaseClient = createDatabaseClient();
  try {
    const result = await seedCarrierConfigs(
      databaseClient.db,
      loadSeedOptionsFromEnv(process.env, process.argv.slice(2))
    );
    console.log(JSON.stringify(result));
  } finally {
    await closeDatabaseClient(databaseClient);
  }
}
