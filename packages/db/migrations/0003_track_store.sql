-- Track store (Plan 06b): the README's tracks and track_observations tables.
-- The README declares `classification` twice on tracks; here `classification`
-- is the identity class (e.g. 'aircraft') and `security_label` the label.

CREATE TABLE tracks (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Operational track id: "<source>:<id within the source>", e.g. "opensky:8990f1".
  track_number    TEXT UNIQUE NOT NULL,
  classification  TEXT NOT NULL DEFAULT 'unknown',
  confidence      REAL NOT NULL DEFAULT 1,
  affiliation     TEXT NOT NULL DEFAULT 'unknown',
  position        GEOMETRY(Point, 4326),
  velocity_mps    REAL,
  heading_deg     REAL,
  altitude_m      REAL,
  source          TEXT NOT NULL,
  security_label  TEXT NOT NULL DEFAULT 'UNCLASSIFIED'
                  CHECK (security_label IN ('UNCLASSIFIED', 'CUI', 'CONFIDENTIAL', 'SECRET', 'TOP_SECRET')),
  metadata        JSONB,
  first_observed  TIMESTAMPTZ NOT NULL,
  last_observed   TIMESTAMPTZ NOT NULL
);
CREATE INDEX tracks_position_gist ON tracks USING GIST (position);

-- Every position report, kept for history trails and replay. `raw_payload`
-- is the labelled track as Nizam received it, so reads can redact per
-- operator exactly as the live picture does.
CREATE TABLE track_observations (
  id              UUID NOT NULL DEFAULT gen_random_uuid(),
  track_id        UUID NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  source          TEXT NOT NULL,
  source_id       TEXT,
  ts              TIMESTAMPTZ NOT NULL,
  position        GEOMETRY(Point, 4326) NOT NULL,
  security_label  TEXT NOT NULL
                  CHECK (security_label IN ('UNCLASSIFIED', 'CUI', 'CONFIDENTIAL', 'SECRET', 'TOP_SECRET')),
  raw_payload     JSONB NOT NULL,
  -- A hypertable's unique keys must include its time column.
  PRIMARY KEY (id, ts)
);
-- One row per report: feeds repeat the last fix until a new one arrives.
CREATE UNIQUE INDEX track_observations_track_ts ON track_observations (track_id, ts DESC);

-- TimescaleDB, where the database has it (e.g. the timescale/timescaledb-ha
-- image): observations become a hypertable. Plain PostGIS works without it.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'timescaledb') THEN
    CREATE EXTENSION IF NOT EXISTS timescaledb;
    PERFORM create_hypertable('track_observations', 'ts');
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'TimescaleDB not used: %', SQLERRM;
END
$$;
