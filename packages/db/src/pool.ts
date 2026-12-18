import pg from "pg";

export const DEFAULT_DATABASE_URL = "postgres://nizam:nizam@localhost:5432/nizam";

export function databaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  return env.DATABASE_URL ?? DEFAULT_DATABASE_URL;
}

export function createPool(connectionString = databaseUrl()): pg.Pool {
  return new pg.Pool({ connectionString, max: 10 });
}

export type { Pool, PoolClient } from "pg";
