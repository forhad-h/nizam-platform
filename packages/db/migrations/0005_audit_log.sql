-- Plan 15: a hash-chained, append-only audit log of security-relevant actions.
-- Each row's hash covers the previous row's hash and its own content
-- (bayt-al-hikma/audit), so altering, removing or reordering rows shows up
-- when the chain is verified (pnpm audit:verify). The trigger below refuses
-- updates, deletes and truncation for every role, the table owner included.
CREATE TABLE IF NOT EXISTS audit_log (
  seq        bigserial PRIMARY KEY,
  at         timestamptz NOT NULL,
  service    text NOT NULL,
  actor      text NOT NULL,
  action     text NOT NULL,
  resource   text NOT NULL,
  outcome    text NOT NULL CHECK (outcome IN ('allowed', 'denied', 'error')),
  detail     jsonb,
  prev_hash  text,
  hash       text NOT NULL UNIQUE
);
CREATE INDEX IF NOT EXISTS audit_log_actor_idx ON audit_log (actor, seq DESC);

CREATE OR REPLACE FUNCTION audit_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END;
$$;

DROP TRIGGER IF EXISTS audit_log_no_change ON audit_log;
CREATE TRIGGER audit_log_no_change BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();
DROP TRIGGER IF EXISTS audit_log_no_truncate ON audit_log;
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_append_only();
