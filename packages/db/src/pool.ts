import pg from "pg";

export const DEFAULT_DATABASE_URL = "postgres://nizam:nizam@localhost:5432/nizam";

export function databaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  return env.DATABASE_URL ?? DEFAULT_DATABASE_URL;
}

export interface PoolOptions {
  /**
   * Called when an idle connection breaks (Postgres restarted or went away).
   * The pool drops that connection and opens a new one on the next query; without
   * a listener the error would end the whole process (failure drill, Plan 18).
   */
  onIdleError?: (err: Error) => void;
  /** How long a query waits for a connection before failing, in ms. */
  connectionTimeoutMillis?: number;
}

export function createPool(connectionString = databaseUrl(), opts: PoolOptions = {}): pg.Pool {
  const pool = new pg.Pool({ connectionString, max: 10, connectionTimeoutMillis: opts.connectionTimeoutMillis ?? 5_000 });
  pool.on("error", opts.onIdleError ?? ((err) => console.error(`[db] idle connection lost: ${err.message}`)));
  return pool;
}

const UNAVAILABLE_CODES = new Set([
  "ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "ETIMEDOUT", "EAI_AGAIN", "EPIPE",
  // Postgres: admin shutdown, crash shutdown, cannot connect now, connection exceptions.
  "57P01", "57P02", "57P03", "08000", "08001", "08003", "08004", "08006",
]);

/** Whether an error means the database can't be reached right now, as opposed to a bad query. */
export function isDatabaseUnavailable(err: unknown): boolean {
  for (let e = err as { code?: unknown; message?: unknown; cause?: unknown; errors?: unknown[] } | undefined, depth = 0; e && depth < 4; e = e.cause as typeof e, depth++) {
    if (typeof e.code === "string" && UNAVAILABLE_CODES.has(e.code)) return true;
    if (typeof e.message === "string" && /Connection terminated|timeout exceeded when trying to connect|connect ECONNREFUSED/i.test(e.message)) return true;
    if (Array.isArray(e.errors) && e.errors.some(isDatabaseUnavailable)) return true;
  }
  return false;
}

/** Whether the database answers a trivial query within `timeoutMs`. */
export async function databaseReady(pool: pg.Pool, timeoutMs = 2_000): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      pool.query("SELECT 1").then(() => true),
      new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), timeoutMs))),
    ]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export type { Pool, PoolClient } from "pg";
