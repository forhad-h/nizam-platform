import { alertSchema, anomalySchema, type Alert, type Anomaly } from "@nizam/core";
import type { Pool } from "pg";

export type PictureEvent = { kind: "alert"; at: number; body: Alert } | { kind: "anomaly"; at: number; body: Anomaly };

/** Keeps an alert or anomaly as raised, for the replay timeline (Plan 16). */
export async function recordEvent(pool: Pool, event: PictureEvent): Promise<void> {
  await pool.query("INSERT INTO picture_events (at, kind, body) VALUES (to_timestamp($1 / 1000.0), $2, $3)", [event.at, event.kind, event.body]);
}

/** Alerts and anomalies raised between two times (epoch ms), oldest first; entries that no longer parse are skipped. */
export async function eventsBetween(pool: Pool, fromMs: number, toMs: number, limit = 2_000): Promise<PictureEvent[]> {
  const { rows } = await pool.query<{ at: Date; kind: string; body: unknown }>(
    `SELECT at, kind, body FROM picture_events WHERE at >= to_timestamp($1 / 1000.0) AND at <= to_timestamp($2 / 1000.0) ORDER BY at LIMIT $3`,
    [fromMs, toMs, limit],
  );
  return rows.flatMap((r): PictureEvent[] => {
    const at = r.at.getTime();
    if (r.kind === "alert") {
      const p = alertSchema.safeParse(r.body);
      return p.success ? [{ kind: "alert", at, body: p.data }] : [];
    }
    const p = anomalySchema.safeParse(r.body);
    return p.success ? [{ kind: "anomaly", at, body: p.data }] : [];
  });
}

export async function pruneEvents(pool: Pool, olderThanMs: number): Promise<number> {
  const { rowCount } = await pool.query("DELETE FROM picture_events WHERE at < to_timestamp($1 / 1000.0)", [olderThanMs]);
  return rowCount ?? 0;
}
