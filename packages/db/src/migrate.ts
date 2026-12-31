import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Pool } from "pg";
import { isDatabaseUnavailable } from "./pool";

export const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations/", import.meta.url));

/**
 * Applies every *.sql file in the migrations folder that has not run yet, in
 * file-name order, each in its own transaction. A Postgres advisory lock keeps
 * two services starting at once from racing.
 */
export async function migrate(pool: Pool, dir = MIGRATIONS_DIR): Promise<string[]> {
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await client.query("SELECT pg_advisory_lock(727001)");
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    const done = new Set(
      (await client.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((r) => r.name),
    );
    const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = await readFile(join(dir, file), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
        await client.query("COMMIT");
        applied.push(file);
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${file} failed: ${(err as Error).message}`, { cause: err });
      }
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock(727001)").catch(() => undefined);
    client.release();
  }
  return applied;
}

/**
 * Migrate once the database answers, trying for a while first, so a service
 * started before Postgres (or while it restarts) waits instead of exiting.
 */
export async function migrateWhenReady(
  pool: Pool,
  opts: { attempts?: number; delayMs?: number; log?: (msg: string) => void; dir?: string } = {},
): Promise<string[]> {
  const { attempts = 30, delayMs = 2_000, log = (m: string) => console.warn(m) } = opts;
  for (let attempt = 1; ; attempt++) {
    try {
      return await migrate(pool, opts.dir);
    } catch (err) {
      if (attempt >= attempts || !isDatabaseUnavailable(err)) throw err;
      log(`database not reachable (attempt ${attempt} of ${attempts}); trying again in ${delayMs / 1000}s`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}
