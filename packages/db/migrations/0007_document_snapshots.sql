-- Plan 16: map history for replay. Each time the collab server saves a map
-- document (a few seconds after edits stop, at most every ten seconds while
-- they go on), its state is also kept as a snapshot, so replay can show the
-- map as it stood then. Pruned with the track history.
CREATE TABLE IF NOT EXISTS document_snapshots (
  document  text NOT NULL,
  at        timestamptz NOT NULL,
  state     bytea NOT NULL,
  PRIMARY KEY (document, at)
);
