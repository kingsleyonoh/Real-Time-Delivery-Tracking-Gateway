function buildLocalDatabaseUrl(env: NodeJS.ProcessEnv): string {
  const localDatabaseUrl = new URL("postgresql://localhost/tracking");
  localDatabaseUrl.port = env.POSTGRES_HOST_PORT ?? "5432";
  localDatabaseUrl.username = "postgres";
  localDatabaseUrl.password = "postgres";

  return localDatabaseUrl.toString();
}

export function getDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  return env.DATABASE_URL ?? buildLocalDatabaseUrl(env);
}
