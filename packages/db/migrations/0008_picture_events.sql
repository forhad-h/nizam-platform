-- Plan 16: geofence alerts and anomalies as they were raised, so replay can
-- put them on its timeline. Each body is the alert or anomaly as raised
-- (with the labelled track), filtered per operator when read, like the live
-- ones. Pruned with the track history.
CREATE TABLE IF NOT EXISTS picture_events (
  seq   bigserial PRIMARY KEY,
  at    timestamptz NOT NULL,
  kind  text NOT NULL CHECK (kind IN ('alert', 'anomaly')),
  body  jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS picture_events_at_idx ON picture_events (at);
