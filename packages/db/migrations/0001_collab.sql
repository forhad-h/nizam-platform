-- Collaboration foundation (Plan 01).
CREATE EXTENSION IF NOT EXISTS postgis;

-- One row per Yjs document (one operational map). `state` is the full Yjs
-- update encoding (Y.encodeStateAsUpdate), which is what Hocuspocus loads.
CREATE TABLE collab_documents (
  name        TEXT PRIMARY KEY,
  state       BYTEA NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- A queryable PostGIS projection of the annotations inside each document.
-- The Yjs state above is the source of truth; this table is rewritten from it
-- on every store so the backend (geofencing, reports, search) can use SQL.
CREATE TABLE map_annotations (
  document    TEXT NOT NULL REFERENCES collab_documents(name) ON DELETE CASCADE,
  id          TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('point', 'line', 'polygon')),
  label       TEXT NOT NULL DEFAULT '',
  color       TEXT NOT NULL,
  created_by  TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL,
  geom        GEOMETRY(Geometry, 4326) NOT NULL,
  PRIMARY KEY (document, id)
);
CREATE INDEX map_annotations_geom_gist ON map_annotations USING GIST (geom);
