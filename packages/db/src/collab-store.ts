import { annotationGeometry, annotationLevel, type Annotation, type Level, type Severity } from "@nizam/core";
import type { Pool } from "pg";

export async function loadDocumentState(pool: Pool, name: string): Promise<Uint8Array | null> {
  const { rows } = await pool.query<{ state: Buffer }>("SELECT state FROM collab_documents WHERE name = $1", [name]);
  const row = rows[0];
  return row ? new Uint8Array(row.state) : null;
}

/**
 * Saves a document's Yjs state and rewrites its PostGIS annotation projection
 * in one transaction, so the two never disagree. `documentLevel` is the
 * label given to annotations that carry none (from before Plan 06).
 */
export async function storeDocumentState(
  pool: Pool,
  name: string,
  state: Uint8Array,
  annotations: Annotation[],
  documentLevel: Level = "UNCLASSIFIED",
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO collab_documents (name, state, updated_at) VALUES ($1, $2, NOW())
       ON CONFLICT (name) DO UPDATE SET state = EXCLUDED.state, updated_at = NOW()`,
      [name, Buffer.from(state)],
    );
    // A snapshot of each save, for replay (Plan 16).
    await client.query(
      `INSERT INTO document_snapshots (document, at, state) VALUES ($1, clock_timestamp(), $2) ON CONFLICT DO NOTHING`,
      [name, Buffer.from(state)],
    );
    await client.query("DELETE FROM map_annotations WHERE document = $1", [name]);
    if (annotations.length > 0) {
      await client.query(
        `INSERT INTO map_annotations (document, id, kind, label, color, created_by, classification, role, severity, created_at, updated_at, geom)
         SELECT $1, a.id, a.kind, a.label, a.color, a.created_by, a.classification, a.role, a.severity,
                to_timestamp(a.created_at / 1000.0), to_timestamp(a.updated_at / 1000.0),
                ST_SetSRID(ST_GeomFromGeoJSON(a.geometry), 4326)
         FROM jsonb_to_recordset($2::jsonb) AS a(
           id text, kind text, label text, color text, created_by text, classification text, role text, severity text,
           created_at double precision, updated_at double precision, geometry text)`,
        [
          name,
          JSON.stringify(
            annotations.map((a) => ({
              id: a.id,
              kind: a.kind,
              label: a.label,
              color: a.color,
              created_by: a.createdBy,
              classification: annotationLevel(a, documentLevel),
              role: a.role ?? null,
              severity: a.role ? (a.severity ?? "warning") : null,
              created_at: a.createdAt,
              updated_at: a.updatedAt,
              geometry: JSON.stringify(annotationGeometry(a)),
            })),
          ),
        ],
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** A geofence as the projection holds it (Plan 08). */
export interface StoredGeofence {
  /** Collab document it lives in, e.g. "map-default.secret". */
  document: string;
  id: string;
  label: string;
  severity: Severity;
  classification: Level;
  /** GeoJSON polygon, closed ring. */
  polygon: { type: "Polygon"; coordinates: Array<Array<[number, number]>> };
  updatedAt: number;
}

/** Every geofence in every map. */
export async function listGeofences(pool: Pool): Promise<StoredGeofence[]> {
  const { rows } = await pool.query<{
    document: string;
    id: string;
    label: string;
    severity: Severity | null;
    classification: Level | null;
    polygon: string;
    updated_at: Date;
  }>(
    `SELECT document, id, label, severity, classification, ST_AsGeoJSON(geom) AS polygon, updated_at
     FROM map_annotations WHERE role = 'geofence' AND kind = 'polygon'`,
  );
  return rows.map((r) => ({
    document: r.document,
    id: r.id,
    label: r.label,
    severity: r.severity ?? "warning",
    classification: r.classification ?? "UNCLASSIFIED",
    polygon: JSON.parse(r.polygon) as StoredGeofence["polygon"],
    updatedAt: r.updated_at.getTime(),
  }));
}

/** A map document's state as last saved at or before a time (epoch ms), for replay; null if none was kept. */
export async function documentStateAt(pool: Pool, name: string, atMs: number): Promise<Uint8Array | null> {
  const { rows } = await pool.query<{ state: Buffer }>(
    `SELECT state FROM document_snapshots WHERE document = $1 AND at <= to_timestamp($2 / 1000.0) ORDER BY at DESC LIMIT 1`,
    [name, atMs],
  );
  return rows[0] ? new Uint8Array(rows[0].state) : null;
}

/** Drops snapshots older than a time (epoch ms), keeping each document's latest so replay still has a starting point. */
export async function pruneDocumentSnapshots(pool: Pool, olderThanMs: number): Promise<number> {
  const { rowCount } = await pool.query(
    `DELETE FROM document_snapshots s WHERE s.at < to_timestamp($1 / 1000.0)
       AND s.at < (SELECT max(at) FROM document_snapshots l WHERE l.document = s.document)`,
    [olderThanMs],
  );
  return rowCount ?? 0;
}
