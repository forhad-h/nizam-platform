import type { Pool } from "pg";

/**
 * Plan 18: the store behind the collab relay (apps/collab/src/relay.ts), by
 * which several collab servers share one map through the Postgres they
 * already use.
 */
export const RELAY_CHANNEL = "nizam_collab";

/** What goes on the NOTIFY channel: a stored document change, or a presence change carried whole. */
export type RelayNotice =
  | { kind: "update"; id: number; document: string; server: string }
  | { kind: "awareness"; document: string; server: string; update: string };

/** Stores a change and announces it, in one statement. Returns its id. */
export async function relayUpdate(pool: Pool, document: string, server: string, update: Uint8Array): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(
    `WITH r AS (INSERT INTO collab_relay (document, server, update) VALUES ($1, $2, $3) RETURNING id)
     SELECT id, pg_notify($4, json_build_object('kind', 'update', 'id', id, 'document', $1::text, 'server', $2::text)::text) FROM r`,
    [document, server, Buffer.from(update), RELAY_CHANNEL],
  );
  return Number(rows[0]!.id);
}

/** Announces a presence change (cursors, selections) without storing it. Kept small by the caller. */
export async function relayAwareness(pool: Pool, document: string, server: string, update: Uint8Array): Promise<void> {
  const notice: RelayNotice = { kind: "awareness", document, server, update: Buffer.from(update).toString("base64") };
  await pool.query("SELECT pg_notify($1, $2)", [RELAY_CHANNEL, JSON.stringify(notice)]);
}

export interface RelayedUpdate {
  id: number;
  document: string;
  server: string;
  update: Uint8Array;
}

const toRelayed = (r: { id: string; document: string; server: string; update: Buffer }): RelayedUpdate => ({
  id: Number(r.id),
  document: r.document,
  server: r.server,
  update: new Uint8Array(r.update),
});

/** One stored change, by id. */
export async function relayedUpdate(pool: Pool, id: number): Promise<RelayedUpdate | null> {
  const { rows } = await pool.query(`SELECT id, document, server, update FROM collab_relay WHERE id = $1`, [id]);
  return rows[0] ? toRelayed(rows[0]) : null;
}

/** Changes to these documents after `afterId`, oldest first, from other servers. */
export async function relayedSince(pool: Pool, documents: readonly string[], afterId: number, excludeServer: string): Promise<RelayedUpdate[]> {
  if (documents.length === 0) return [];
  const { rows } = await pool.query(
    `SELECT id, document, server, update FROM collab_relay WHERE document = ANY($1) AND id > $2 AND server <> $3 ORDER BY id`,
    [documents, afterId, excludeServer],
  );
  return rows.map(toRelayed);
}

/** The newest stored id, or 0. */
export async function latestRelayId(pool: Pool): Promise<number> {
  const { rows } = await pool.query<{ id: string | null }>(`SELECT max(id) AS id FROM collab_relay`);
  return Number(rows[0]?.id ?? 0);
}

/** Removes changes older than `keepMs`. Returns how many went. */
export async function pruneRelay(pool: Pool, keepMs: number): Promise<number> {
  const { rowCount } = await pool.query(`DELETE FROM collab_relay WHERE at < now() - make_interval(secs => $1)`, [keepMs / 1000]);
  return rowCount ?? 0;
}
