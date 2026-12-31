import { describe, expect, it } from "vitest";
import { createPool, databaseReady, isDatabaseUnavailable } from "./pool";
import { migrateWhenReady } from "./migrate";

describe("database outages (failure drills)", () => {
  it("tells an unreachable database from a bad query", () => {
    expect(isDatabaseUnavailable(Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), { code: "ECONNREFUSED" }))).toBe(true);
    expect(isDatabaseUnavailable(Object.assign(new Error("terminating connection due to administrator command"), { code: "57P01" }))).toBe(true);
    expect(isDatabaseUnavailable(new Error("Connection terminated unexpectedly"))).toBe(true);
    expect(isDatabaseUnavailable(new Error("timeout exceeded when trying to connect"))).toBe(true);
    expect(isDatabaseUnavailable(new AggregateError([Object.assign(new Error("x"), { code: "ECONNREFUSED" })]))).toBe(true);
    expect(isDatabaseUnavailable(new Error("wrapped", { cause: Object.assign(new Error("y"), { code: "08006" }) }))).toBe(true);
    expect(isDatabaseUnavailable(Object.assign(new Error('relation "x" does not exist'), { code: "42P01" }))).toBe(false);
    expect(isDatabaseUnavailable(Object.assign(new Error("duplicate key"), { code: "23505" }))).toBe(false);
    expect(isDatabaseUnavailable(undefined)).toBe(false);
  });

  it("keeps a broken idle connection from ending the process", () => {
    const seen: string[] = [];
    const pool = createPool("postgres://nizam:nizam@127.0.0.1:9/nizam", { onIdleError: (e) => seen.push(e.message) });
    expect(pool.listenerCount("error")).toBe(1);
    pool.emit("error", new Error("terminating connection due to administrator command"));
    expect(seen).toEqual(["terminating connection due to administrator command"]);
    void pool.end();
  });

  it("reports an unreachable database as not ready, quickly", async () => {
    const pool = createPool("postgres://nizam:nizam@127.0.0.1:9/nizam", { connectionTimeoutMillis: 500 });
    const started = Date.now();
    expect(await databaseReady(pool, 1_000)).toBe(false);
    expect(Date.now() - started).toBeLessThan(1_500);
    await pool.end();
  });

  it("waits for the database before migrating, then gives up", async () => {
    const pool = createPool("postgres://nizam:nizam@127.0.0.1:9/nizam", { connectionTimeoutMillis: 300 });
    const log: string[] = [];
    await expect(migrateWhenReady(pool, { attempts: 3, delayMs: 10, log: (m) => log.push(m) })).rejects.toThrow();
    expect(log).toHaveLength(2);
    expect(log[0]).toMatch(/attempt 1 of 3/);
    await pool.end();
  });
});
