import { chainAuditRecord, verifyAuditChain, type AuditRecord, type ChainedAuditRow } from "bayt-al-hikma/audit";
import type { Pool, PoolClient } from "pg";

/** Whether the action went ahead, was refused, or could not be decided. */
export type AuditOutcome = "allowed" | "denied" | "error";

/** One security-relevant action (Plan 15). */
export interface AuditEntry {
  /** When it happened, unix ms (defaults to now). */
  at?: number;
  /** Which service saw it: "api" or "collab". */
  service: string;
  /** The operator's username, or "anonymous" when no valid token came with it. */
  actor: string;
  /** What was attempted, e.g. "map.open" or "GET /api/tracks". */
  action: string;
  /** What it was attempted on, e.g. a map document or a track. */
  resource: string;
  outcome: AuditOutcome;
  /** Anything else worth keeping (a reason, a scope). JSON-like values only. */
  detail?: Record<string, unknown>;
}

export interface AuditRow extends Required<Omit<AuditEntry, "detail">> {
  seq: number;
  detail: Record<string, unknown> | null;
  prevHash: string | null;
  hash: string;
}

export type AuditCheck = { ok: true; count: number } | { ok: false; seq: number; reason: "hash_mismatch" | "broken_link" | "genesis" };

/** Something rows can be read with: the pool, or a client inside a transaction. */
type Queryable = Pick<Pool | PoolClient, "query">;

/** One advisory lock serialises every writer (the API and the collab server alike). */
const AUDIT_LOCK = 727015;

/** The content a row's hash covers. Built the same way when writing and when verifying. */
function recordOf(e: { at: number; service: string; actor: string; action: string; resource: string; outcome: string; detail: Record<string, unknown> | null }): AuditRecord {
  return {
    at: new Date(e.at).toISOString(),
    service: e.service,
    actor: e.actor,
    action: e.action,
    resource: e.resource,
    outcome: e.outcome,
    ...(e.detail ? { detail: e.detail } : {}),
  };
}

interface DbRow {
  seq: string;
  at: Date;
  service: string;
  actor: string;
  action: string;
  resource: string;
  outcome: AuditOutcome;
  detail: Record<string, unknown> | null;
  prev_hash: string | null;
  hash: string;
}

const toRow = (r: DbRow): AuditRow => ({
  seq: Number(r.seq),
  at: r.at.getTime(),
  service: r.service,
  actor: r.actor,
  action: r.action,
  resource: r.resource,
  outcome: r.outcome,
  detail: r.detail,
  prevHash: r.prev_hash,
  hash: r.hash,
});

/** Appends entries to the end of the chain, in order, in one transaction. */
export async function appendAudit(pool: Pool, entries: readonly AuditEntry[]): Promise<void> {
  if (entries.length === 0) return;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [AUDIT_LOCK]);
    let prev = (await client.query<{ hash: string }>("SELECT hash FROM audit_log ORDER BY seq DESC LIMIT 1")).rows[0]?.hash ?? null;
    for (const entry of entries) {
      const e = { ...entry, at: entry.at ?? Date.now(), detail: entry.detail && Object.keys(entry.detail).length > 0 ? entry.detail : null };
      const row = await chainAuditRecord(prev, recordOf(e));
      await client.query(
        `INSERT INTO audit_log (at, service, actor, action, resource, outcome, detail, prev_hash, hash)
         VALUES (to_timestamp($1 / 1000.0), $2, $3, $4, $5, $6, $7, $8, $9)`,
        [e.at, e.service, e.actor, e.action, e.resource, e.outcome, e.detail, row.prevHash, row.hash],
      );
      prev = row.hash;
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** The newest entries first, optionally before a sequence number (for paging back). */
export async function readAudit(db: Queryable, opts: { limit?: number; before?: number; actor?: string } = {}): Promise<AuditRow[]> {
  const limit = Math.min(Math.max(1, Math.floor(opts.limit ?? 100)), 1_000);
  const res = await db.query<DbRow>(
    `SELECT seq, at, service, actor, action, resource, outcome, detail, prev_hash, hash FROM audit_log
     WHERE ($1::bigint IS NULL OR seq < $1) AND ($2::text IS NULL OR actor = $2)
     ORDER BY seq DESC LIMIT $3`,
    [opts.before ?? null, opts.actor ?? null, limit],
  );
  return res.rows.map(toRow);
}

/**
 * Walks the whole chain from the first row, a batch at a time, and reports the
 * first row whose content or link doesn't check out.
 */
export async function verifyAuditLog(db: Queryable, batchSize = 1_000): Promise<AuditCheck> {
  const seqs: number[] = [];
  async function* rows(): AsyncGenerator<ChainedAuditRow> {
    let after = 0;
    for (;;) {
      const res = await db.query<DbRow>(
        `SELECT seq, at, service, actor, action, resource, outcome, detail, prev_hash, hash FROM audit_log
         WHERE seq > $1 ORDER BY seq LIMIT $2`,
        [after, batchSize],
      );
      for (const r of res.rows.map(toRow)) {
        seqs.push(r.seq);
        yield { prevHash: r.prevHash, hash: r.hash, record: recordOf(r) };
      }
      if (res.rows.length < batchSize) return;
      after = Number(res.rows[res.rows.length - 1]!.seq);
    }
  }
  const check = await verifyAuditChain(rows());
  return check.ok ? { ok: true, count: check.count } : { ok: false, seq: seqs[check.index] ?? -1, reason: check.reason };
}

/**
 * A writer for a running service: record() never blocks or throws; entries are
 * written in order, a batch at a time. A failed write is logged and retried
 * with the next batch, so nothing is dropped while the database comes back.
 */
export class AuditLog {
  private queue: AuditEntry[] = [];
  private writing: Promise<void> | null = null;

  constructor(
    private readonly pool: Pool,
    private readonly log: (msg: string) => void = (msg) => console.error(`[audit] ${msg}`),
    private readonly maxQueue = 10_000,
    /** Called with each entry once it is in the chain, e.g. to send it to the shared monitoring setup. */
    private readonly onWritten?: (entry: AuditEntry & { at: number }) => void,
  ) {}

  record(entry: AuditEntry): void {
    this.queue.push({ ...entry, at: entry.at ?? Date.now() });
    if (this.queue.length > this.maxQueue) {
      const dropped = this.queue.length - this.maxQueue;
      this.queue.splice(0, dropped);
      this.log(`dropped ${dropped} oldest unwritten entries`);
    }
    this.writing ??= this.drain();
  }

  /** Resolves once everything recorded so far is written (or has failed to be). */
  async flush(): Promise<void> {
    while (this.writing) await this.writing;
  }

  private async drain(): Promise<void> {
    try {
      while (this.queue.length > 0) {
        const batch = this.queue.slice(0, 200);
        try {
          await appendAudit(this.pool, batch);
          this.queue.splice(0, batch.length);
          if (this.onWritten) for (const e of batch) this.onWritten({ ...e, at: e.at ?? Date.now() });
        } catch (err) {
          this.log(`could not write ${batch.length} entries: ${err instanceof Error ? err.message : String(err)}`);
          return; // Retried on the next record().
        }
      }
    } finally {
      this.writing = null;
    }
  }
}
