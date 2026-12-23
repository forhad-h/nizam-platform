import { annotationGeometry, annotationLevel, type Annotation, type Level } from "@nizam/core";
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
    await client.query("DELETE FROM map_annotations WHERE document = $1", [name]);
    if (annotations.length > 0) {
      await client.query(
        `INSERT INTO map_annotations (document, id, kind, label, color, created_by, classification, created_at, updated_at, geom)
         SELECT $1, a.id, a.kind, a.label, a.color, a.created_by, a.classification,
                to_timestamp(a.created_at / 1000.0), to_timestamp(a.updated_at / 1000.0),
                ST_SetSRID(ST_GeomFromGeoJSON(a.geometry), 4326)
         FROM jsonb_to_recordset($2::jsonb) AS a(
           id text, kind text, label text, color text, created_by text, classification text,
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
