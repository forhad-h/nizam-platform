-- Plan 18: several collab servers sharing one map. Each server writes the
-- changes its operators make here and announces them with NOTIFY; the others
-- apply them to the same map. A server that opens a map replays the recent
-- changes too, so nothing saved elsewhere but not yet stored is missed.
-- Rows are kept a few minutes (longer than a store is ever delayed), then pruned.
CREATE TABLE IF NOT EXISTS collab_relay (
  id        bigserial PRIMARY KEY,
  document  text NOT NULL,
  server    text NOT NULL,
  update    bytea NOT NULL,
  at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS collab_relay_document_idx ON collab_relay (document, id);
CREATE INDEX IF NOT EXISTS collab_relay_at_idx ON collab_relay (at);
