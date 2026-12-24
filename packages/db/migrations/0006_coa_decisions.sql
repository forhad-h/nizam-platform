-- Plan 11: decisions on courses of action, kept outside the CRDT. Each row is
-- one change of status; the latest row per COA is its current status. The
-- content decided on is kept with it, so what was approved can't drift with
-- later edits. Rows are never changed or removed.
CREATE TABLE IF NOT EXISTS coa_decisions (
  seq        bigserial PRIMARY KEY,
  document   text NOT NULL,
  coa_id     text NOT NULL,
  status     text NOT NULL CHECK (status IN ('draft', 'under_review', 'approved', 'rejected')),
  actor      text NOT NULL,
  actor_id   text NOT NULL,
  at         timestamptz NOT NULL DEFAULT now(),
  note       text NOT NULL DEFAULT '',
  content    jsonb NOT NULL,
  digest     text NOT NULL
);
CREATE INDEX IF NOT EXISTS coa_decisions_coa_idx ON coa_decisions (document, coa_id, seq DESC);

CREATE OR REPLACE FUNCTION coa_decisions_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'coa_decisions is append-only';
END;
$$;
DROP TRIGGER IF EXISTS coa_decisions_no_change ON coa_decisions;
CREATE TRIGGER coa_decisions_no_change BEFORE UPDATE OR DELETE ON coa_decisions
  FOR EACH ROW EXECUTE FUNCTION coa_decisions_append_only();
