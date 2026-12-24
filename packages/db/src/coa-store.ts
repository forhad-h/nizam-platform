import type { CoaStatus } from "@nizam/core";
import type { Pool } from "pg";

/** One change of a COA's status, with the content it was made on. */
export interface CoaDecision {
  seq: number;
  document: string;
  coaId: string;
  status: CoaStatus;
  actor: string;
  actorId: string;
  at: number;
  note: string;
  content: Record<string, unknown>;
  digest: string;
}

/** The status changed under the caller: someone else decided first. */
export class CoaConflict extends Error {
  constructor(readonly current: CoaStatus) {
    super(`the plan is ${current.replace("_", " ")} now`);
    this.name = "CoaConflict";
  }
}

interface Row {
  seq: string;
  document: string;
  coa_id: string;
  status: CoaStatus;
  actor: string;
  actor_id: string;
  at: Date;
  note: string;
  content: Record<string, unknown>;
  digest: string;
}
const toDecision = (r: Row): CoaDecision => ({
  seq: Number(r.seq),
  document: r.document,
  coaId: r.coa_id,
  status: r.status,
  actor: r.actor,
  actorId: r.actor_id,
  at: r.at.getTime(),
  note: r.note,
  content: r.content,
  digest: r.digest,
});

/** Each COA's latest decision in a document, keyed by COA id. COAs never decided on are draft and absent. */
export async function coaStatuses(pool: Pool, document: string): Promise<Map<string, CoaDecision>> {
  const { rows } = await pool.query<Row>(
    `SELECT DISTINCT ON (coa_id) * FROM coa_decisions WHERE document = $1 ORDER BY coa_id, seq DESC`,
    [document],
  );
  return new Map(rows.map((r) => [r.coa_id, toDecision(r)]));
}

/** Every decision on one COA, oldest first. */
export async function coaHistory(pool: Pool, document: string, coaId: string): Promise<CoaDecision[]> {
  const { rows } = await pool.query<Row>(`SELECT * FROM coa_decisions WHERE document = $1 AND coa_id = $2 ORDER BY seq`, [document, coaId]);
  return rows.map(toDecision);
}

/**
 * Moves a COA from `from` to `to`, only if `from` is still its status (a
 * compare-and-set under a lock on that COA), so two supervisors deciding at
 * once can't both win. Throws CoaConflict with the status it found otherwise.
 */
export async function decideCoa(
  pool: Pool,
  d: { document: string; coaId: string; from: CoaStatus; to: CoaStatus; actor: string; actorId: string; note?: string; content: Record<string, unknown>; digest: string },
): Promise<CoaDecision> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`coa:${d.document}:${d.coaId}`]);
    const latest = await client.query<{ status: CoaStatus }>(
      `SELECT status FROM coa_decisions WHERE document = $1 AND coa_id = $2 ORDER BY seq DESC LIMIT 1`,
      [d.document, d.coaId],
    );
    const current = latest.rows[0]?.status ?? "draft";
    if (current !== d.from) throw new CoaConflict(current);
    const { rows } = await client.query<Row>(
      `INSERT INTO coa_decisions (document, coa_id, status, actor, actor_id, note, content, digest)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [d.document, d.coaId, d.to, d.actor, d.actorId, d.note ?? "", d.content, d.digest],
    );
    await client.query("COMMIT");
    return toDecision(rows[0]!);
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Every decision on any COA in a document between two times (epoch ms), oldest first, for the replay timeline. */
export async function coaDecisionsBetween(pool: Pool, document: string, fromMs: number, toMs: number): Promise<CoaDecision[]> {
  const { rows } = await pool.query<Row>(
    `SELECT * FROM coa_decisions WHERE document = $1 AND at >= to_timestamp($2 / 1000.0) AND at <= to_timestamp($3 / 1000.0) ORDER BY seq`,
    [document, fromMs, toMs],
  );
  return rows.map(toDecision);
}
