-- A sessão registrada pertence à conta e sobrevive a pausas, recargas e ao encerramento do plano.
CREATE TABLE study_sessions (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  state text NOT NULL CHECK (octet_length(state) <= 60000),
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id)
);
ALTER TABLE study_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON study_sessions TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON study_sessions TO app_person;
GRANT SELECT, DELETE ON study_sessions TO app_eraser;
CREATE POLICY eliminacao ON study_sessions TO app_eraser
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
CREATE VIEW sync_study_sessions WITH (security_invoker = true) AS
  SELECT owner_id, id, version, jsonb_build_object('state', state) AS fields FROM study_sessions;
GRANT SELECT ON sync_study_sessions TO app_person;
