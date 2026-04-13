export type PostgresConfig = {
  enabled: boolean;
  databaseUrl: string;
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl: boolean;
};

function asBool(value: string | undefined, defaultValue: boolean = false): boolean {
  const normalized = String(value ?? String(defaultValue)).trim().toLowerCase();
  return normalized === "true" || normalized === "1" || normalized === "yes";
}

export function postgresConfigFromEnv(): PostgresConfig {
  const databaseUrl = String(process.env.DATABASE_URL || "").trim();
  const host = String(process.env.DB_HOST || "127.0.0.1").trim();
  const port = Number(process.env.DB_PORT || 5432);
  const user = String(process.env.DB_USER || "postgres").trim();
  const password = String(process.env.DB_PASSWORD || "postgres");
  const database = String(process.env.DB_NAME || "openclaw_oms").trim();
  const ssl = asBool(process.env.DB_SSL, false);

  return {
    enabled: asBool(process.env.DB_ENABLED, false),
    databaseUrl,
    host,
    port,
    user,
    password,
    database,
    ssl,
  };
}

export function toSafeDbConfig(config: PostgresConfig) {
  return {
    enabled: config.enabled,
    hasDatabaseUrl: config.databaseUrl.length > 0,
    host: config.host,
    port: config.port,
    user: config.user,
    database: config.database,
    ssl: config.ssl,
  };
}
