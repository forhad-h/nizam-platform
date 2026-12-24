import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CoaConflict, coaHistory, coaStatuses, decideCoa } from "./coa-store";
import { migrate } from "./migrate";
import { createPool, type Pool } from "./pool";

/** COA decisions against a real Postgres. Runs when DATABASE_URL is set. */
const DATABASE_URL = process.env.DATABASE_URL;

describe.skipIf(!DATABASE_URL)("COA decisions (Postgres)", () => {
  let pool: Pool;
  const document = `map-coatest-${Date.now().toString(36)}`;
  const base = { document, coaId: "c1", content: { title: "Plan" }, digest: "d1" };

  beforeAll(async () => {
    pool = createPool(DATABASE_URL);
    await migrate(pool);
  });
  afterAll(async () => {
    await pool?.end();
  });

  it("moves a plan through review, refusing a decision made on a stale status", async () => {
    await decideCoa(pool, { ...base, from: "draft", to: "under_review", actor: "bilal", actorId: "user-bilal" });
    // Two supervisors decide at once: one wins, the other is told what happened.
    const results = await Promise.allSettled([
      decideCoa(pool, { ...base, from: "under_review", to: "approved", actor: "amira", actorId: "user-amira", note: "go" }),
      decideCoa(pool, { ...base, from: "under_review", to: "rejected", actor: "omar", actorId: "user-omar" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(lost.reason).toBeInstanceOf(CoaConflict);

    const status = (await coaStatuses(pool, document)).get("c1")!;
    expect(["approved", "rejected"]).toContain(status.status);
    expect((await coaHistory(pool, document, "c1")).map((d) => d.status)).toEqual(["under_review", status.status]);
    await expect(pool.query("DELETE FROM coa_decisions WHERE document = $1", [document])).rejects.toThrow(/append-only/);
  });
});
