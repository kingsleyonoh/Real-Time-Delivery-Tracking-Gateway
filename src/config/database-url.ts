const databaseUrlError = "DATABASE_URL must be a valid postgresql:// or postgres:// URL";

function assertPostgresUrl(value: string, errorMessage = databaseUrlError): void {
  let parsedUrl: URL;

  try {
    parsedUrl = new URL(value);
  } catch {
    throw new Error(errorMessage);
  }

  if (parsedUrl.protocol !== "postgresql:" && parsedUrl.protocol !== "postgres:") {
    throw new Error(errorMessage);
  }
}

function getLocalPostgresPort(env: NodeJS.ProcessEnv): string {
  const port = env.POSTGRES_HOST_PORT ?? "5432";

  if (!/^\d+$/.test(port)) {
    throw new Error("POSTGRES_HOST_PORT must be a numeric TCP port");
  }

  return port;
}

function buildLocalDatabaseUrl(env: NodeJS.ProcessEnv): string {
  const localDatabaseUrl = new URL("postgresql://localhost/tracking");
  localDatabaseUrl.port = getLocalPostgresPort(env);
  localDatabaseUrl.username = "postgres";
  localDatabaseUrl.password = "postgres";

  return localDatabaseUrl.toString();
}

export function getDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  if (env.DATABASE_URL) {
    assertPostgresUrl(env.DATABASE_URL);
    return env.DATABASE_URL;
  }

  const databaseUrl = buildLocalDatabaseUrl(env);
  assertPostgresUrl(databaseUrl, "Local database URL must be a valid PostgreSQL URL");

  return databaseUrl;
}
