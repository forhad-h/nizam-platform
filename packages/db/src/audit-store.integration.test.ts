import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuditLog, appendAudit, readAudit, verifyAuditLog } from "./audit-store";
import { migrate } from "./migrate";
import { createPool, type Pool } from "./pool";

/** The audit log against a real Postgres. Runs when DATABASE_URL is set. */
const DATABASE_URL = process.env.DATABASE_URL;

describe.skipIf(!DATABASE_URL)("audit log (Postgres)", () => {
  let pool: Pool;
  const actor = `tester-${Date.now().toString(36)}`;

  beforeAll(async () => {
    pool = createPool(DATABASE_URL);
    await migrate(pool);
  });
  afterAll(async () => {
    await pool?.end();
  });

  it("chains entries in order and verifies the whole log", async () => {
    await appendAudit(pool, [
      { service: "api", actor, action: "map.open", resource: "map-default", outcome: "allowed", detail: { access: "draw", z: 1, a: [1, 2] } },
      { service: "collab", actor, action: "map.open", resource: "map-harbor", outcome: "denied", detail: { reason: "region" } },
    ]);
    const rows = await readAudit(pool, { actor });
    expect(rows.map((r) => [r.action, r.resource, r.outcome])).toEqual([
      ["map.open", "map-harbor", "denied"],
      ["map.open", "map-default", "allowed"],
    ]);
    expect(rows[0]!.prevHash).toBe(rows[1]!.hash);
    const check = await verifyAuditLog(pool);
    expect(check.ok).toBe(true);
  });

  it("refuses changes and deletions, for the table's owner too", async () => {
    await appendAudit(pool, [{ service: "api", actor, action: "audit.read", resource: "audit_log", outcome: "allowed" }]);
    await expect(pool.query("UPDATE audit_log SET outcome = 'denied' WHERE actor = $1", [actor])).rejects.toThrow(/append-only/);
    await expect(pool.query("DELETE FROM audit_log WHERE actor = $1", [actor])).rejects.toThrow(/append-only/);
    await expect(pool.query("TRUNCATE audit_log")).rejects.toThrow(/append-only/);
  });

  it("finds a changed or removed row", async () => {
    await appendAudit(pool, [
      { service: "api", actor, action: "track.history", resource: "opensky:abc", outcome: "allowed" },
      { service: "api", actor, action: "track.history", resource: "opensky:def", outcome: "allowed" },
    ]);
    const [last, before] = await readAudit(pool, { actor, limit: 2 });
    // Tamper inside a transaction that is rolled back (the owner can switch the trigger off, which is why it is verified).
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("ALTER TABLE audit_log DISABLE TRIGGER audit_log_no_change");
      await client.query("UPDATE audit_log SET resource = 'opensky:xyz' WHERE seq = $1", [before!.seq]);
      expect(await verifyAuditLog(client, 7)).toEqual({ ok: false, seq: before!.seq, reason: "hash_mismatch" });
      await client.query("ROLLBACK");
      await client.query("BEGIN");
      await client.query("ALTER TABLE audit_log DISABLE TRIGGER audit_log_no_change");
      await client.query("DELETE FROM audit_log WHERE seq = $1", [before!.seq]);
      expect(await verifyAuditLog(client)).toEqual({ ok: false, seq: last!.seq, reason: "broken_link" });
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
    expect((await verifyAuditLog(pool)).ok).toBe(true);
  });

  it("writes what a running service records, in order", async () => {
    const log = new AuditLog(pool);
    for (let i = 0; i < 5; i++) log.record({ service: "api", actor, action: "stream.open", resource: `n${i}`, outcome: "allowed" });
    await log.flush();
    const rows = await readAudit(pool, { actor, limit: 5 });
    expect(rows.map((r) => r.resource)).toEqual(["n4", "n3", "n2", "n1", "n0"]);
  });
});
