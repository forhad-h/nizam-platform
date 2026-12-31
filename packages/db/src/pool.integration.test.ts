import { afterAll, describe, expect, it } from "vitest";
import { createPool, databaseReady } from "./pool";

const url = process.env.DATABASE_URL;

/**
 * The drill that once crashed the API (Plan 18): Postgres drops every
 * connection (as on a restart). The pool reports it, keeps the process alive,
 * and the next query opens a new connection.
 */
describe.skipIf(!url)("pool when Postgres drops its connections", () => {
  const seen: string[] = [];
  const pool = createPool(url, { onIdleError: (e) => seen.push(e.message) });
  const admin = createPool(url);
  afterAll(async () => {
    await pool.end();
    await admin.end();
  });

  it("survives and reconnects", async () => {
    const { rows } = await pool.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    expect(await databaseReady(pool)).toBe(true);
    await admin.query("SELECT pg_terminate_backend($1)", [rows[0]!.pid]);
    await new Promise((r) => setTimeout(r, 200));
    expect(seen.length).toBeGreaterThan(0);
    const again = await pool.query<{ one: number }>("SELECT 1 AS one");
    expect(again.rows[0]!.one).toBe(1);
  });
});
