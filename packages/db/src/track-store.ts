import { trackSchema, type Track } from "@nizam/core";
import type { Pool } from "pg";

/** "<source>:<id>", the operational track id in the tracks table. */
export const trackNumber = (t: Pick<Track, "source" | "id">): string => `${t.source}:${t.id}`;

/**
 * Records one poll's labelled tracks: each track's latest state in `tracks`,
 * and its position report in `track_observations` (once per report time).
 * One statement each, in one transaction.
 */
export async function recordTracks(pool: Pool, tracks: readonly Track[], identity = "aircraft"): Promise<void> {
  if (tracks.length === 0) return;
  const rows = JSON.stringify(
    tracks.map((t) => ({
      track_number: trackNumber(t),
      source: t.source,
      source_id: t.id,
      ts: t.lastContact,
      lon: t.lon,
      lat: t.lat,
      velocity_mps: t.velocityMps,
      heading_deg: t.headingDeg,
      altitude_m: t.altitudeM,
      security_label: t.classification ?? "UNCLASSIFIED",
      payload: t,
    })),
  );
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO tracks (track_number, classification, source, position, velocity_mps, heading_deg, altitude_m,
                           security_label, first_observed, last_observed)
       SELECT r.track_number, $2, r.source, ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326), r.velocity_mps, r.heading_deg,
              r.altitude_m, r.security_label, to_timestamp(r.ts), to_timestamp(r.ts)
       FROM jsonb_to_recordset($1::jsonb) AS r(track_number text, source text, ts double precision, lon double precision,
            lat double precision, velocity_mps real, heading_deg real, altitude_m real, security_label text)
       ON CONFLICT (track_number) DO UPDATE SET
         position = EXCLUDED.position, velocity_mps = EXCLUDED.velocity_mps, heading_deg = EXCLUDED.heading_deg,
         altitude_m = EXCLUDED.altitude_m, security_label = EXCLUDED.security_label,
         last_observed = GREATEST(tracks.last_observed, EXCLUDED.last_observed)`,
      [rows, identity],
    );
    await client.query(
      `INSERT INTO track_observations (track_id, source, source_id, ts, position, security_label, raw_payload)
       SELECT t.id, r.source, r.source_id, to_timestamp(r.ts), ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326),
              r.security_label, r.payload
       FROM jsonb_to_recordset($1::jsonb) AS r(track_number text, source text, source_id text, ts double precision,
            lon double precision, lat double precision, security_label text, payload jsonb)
       JOIN tracks t ON t.track_number = r.track_number
       ON CONFLICT (track_id, ts) DO NOTHING`,
      [rows],
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** A track's recorded reports since a time (epoch ms), oldest first, as the labelled tracks that were recorded. */
export async function trackHistory(pool: Pool, number: string, sinceMs: number, limit = 2_000): Promise<Track[]> {
  const { rows } = await pool.query<{ raw_payload: unknown }>(
    `SELECT o.raw_payload FROM track_observations o JOIN tracks t ON t.id = o.track_id
     WHERE t.track_number = $1 AND o.ts >= to_timestamp($2 / 1000.0)
     ORDER BY o.ts DESC LIMIT $3`,
    [number, sinceMs, limit],
  );
  return rows.flatMap((r) => {
    const parsed = trackSchema.safeParse(r.raw_payload);
    return parsed.success ? [parsed.data] : [];
  }).reverse();
}

/**
 * The recorded picture at a past time (epoch ms), for replay (Plan 16): each
 * track's latest report at or before `atMs`, if it is no older than
 * `staleMs` (a track that stopped reporting drops out, as it does live).
 */
export async function pictureAt(pool: Pool, atMs: number, staleMs = 180_000, limit = 5_000): Promise<Track[]> {
  const { rows } = await pool.query<{ raw_payload: unknown }>(
    `SELECT DISTINCT ON (o.track_id) o.raw_payload FROM track_observations o
     WHERE o.ts <= to_timestamp($1 / 1000.0) AND o.ts > to_timestamp(($1 - $2) / 1000.0)
     ORDER BY o.track_id, o.ts DESC LIMIT $3`,
    [atMs, staleMs, limit],
  );
  return rows.flatMap((r) => {
    const parsed = trackSchema.safeParse(r.raw_payload);
    return parsed.success ? [parsed.data] : [];
  });
}

/**
 * Every recorded report between two times (epoch ms), oldest first, at most
 * `limit` (the newest are kept when there are more), and whether some were
 * left out. For air-gap bundles (Plan 14).
 */
export async function reportsBetween(pool: Pool, fromMs: number, toMs: number, limit = 100_000): Promise<{ reports: Track[]; truncated: boolean }> {
  const { rows } = await pool.query<{ raw_payload: unknown }>(
    `SELECT raw_payload FROM track_observations WHERE ts >= to_timestamp($1 / 1000.0) AND ts <= to_timestamp($2 / 1000.0)
     ORDER BY ts DESC LIMIT $3`,
    [fromMs, toMs, limit + 1],
  );
  const reports = rows.slice(0, limit).flatMap((r) => {
    const parsed = trackSchema.safeParse(r.raw_payload);
    return parsed.success ? [parsed.data] : [];
  });
  return { reports: reports.reverse(), truncated: rows.length > limit };
}

/**
 * Adds reports carried in from another site (Plan 14) to the history. A
 * report already held is skipped, and a track's latest state only moves
 * forward, so importing older history or the same bundle twice changes
 * nothing it shouldn't. Returns how many reports were new.
 */
export async function importTrackReports(pool: Pool, reports: readonly Track[], identity = "aircraft"): Promise<number> {
  if (reports.length === 0) return 0;
  const rows = JSON.stringify(
    reports.map((t) => ({
      track_number: trackNumber(t),
      source: t.source,
      source_id: t.id,
      ts: t.lastContact,
      lon: t.lon,
      lat: t.lat,
      velocity_mps: t.velocityMps,
      heading_deg: t.headingDeg,
      altitude_m: t.altitudeM,
      security_label: t.classification ?? "UNCLASSIFIED",
      payload: t,
    })),
  );
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Latest report per track in the batch, so one row per track in the upsert.
    await client.query(
      `INSERT INTO tracks (track_number, classification, source, position, velocity_mps, heading_deg, altitude_m,
                           security_label, first_observed, last_observed)
       SELECT DISTINCT ON (r.track_number) r.track_number, $2, r.source, ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326),
              r.velocity_mps, r.heading_deg, r.altitude_m, r.security_label, to_timestamp(r.ts), to_timestamp(r.ts)
       FROM jsonb_to_recordset($1::jsonb) AS r(track_number text, source text, ts double precision, lon double precision,
            lat double precision, velocity_mps real, heading_deg real, altitude_m real, security_label text)
       ORDER BY r.track_number, r.ts DESC
       ON CONFLICT (track_number) DO UPDATE SET
         position = EXCLUDED.position, velocity_mps = EXCLUDED.velocity_mps, heading_deg = EXCLUDED.heading_deg,
         altitude_m = EXCLUDED.altitude_m, security_label = EXCLUDED.security_label, last_observed = EXCLUDED.last_observed
       WHERE tracks.last_observed < EXCLUDED.last_observed`,
      [rows, identity],
    );
    const { rowCount } = await client.query(
      `INSERT INTO track_observations (track_id, source, source_id, ts, position, security_label, raw_payload)
       SELECT t.id, r.source, r.source_id, to_timestamp(r.ts), ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326),
              r.security_label, r.payload
       FROM jsonb_to_recordset($1::jsonb) AS r(track_number text, source text, source_id text, ts double precision,
            lon double precision, lat double precision, security_label text, payload jsonb)
       JOIN tracks t ON t.track_number = r.track_number
       ON CONFLICT (track_id, ts) DO NOTHING`,
      [rows],
    );
    await client.query("COMMIT");
    return rowCount ?? 0;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** The span of recorded history (epoch ms), or null when nothing is recorded yet. */
export async function historySpan(pool: Pool): Promise<{ from: number; to: number } | null> {
  const { rows } = await pool.query<{ from: Date | null; to: Date | null }>(`SELECT min(ts) AS "from", max(ts) AS "to" FROM track_observations`);
  const r = rows[0];
  return r?.from && r.to ? { from: r.from.getTime(), to: r.to.getTime() } : null;
}

/** Deletes reports older than a time (epoch ms), and tracks with none left. Returns how many reports went. */
export async function pruneTrackHistory(pool: Pool, olderThanMs: number): Promise<number> {
  const { rowCount } = await pool.query("DELETE FROM track_observations WHERE ts < to_timestamp($1 / 1000.0)", [olderThanMs]);
  await pool.query("DELETE FROM tracks WHERE last_observed < to_timestamp($1 / 1000.0)", [olderThanMs]);
  return rowCount ?? 0;
}
