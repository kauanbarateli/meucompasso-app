-- O plano guarda a janela pedida e o que cada sessão cobre; as sessões são compromissos (MC15-02).
CREATE TABLE study_plans (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  state text NOT NULL CHECK (octet_length(state) <= 1000000),
  deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id)
);
ALTER TABLE study_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_plans FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON study_plans TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON study_plans TO app_person;
CREATE VIEW sync_study_plans WITH (security_invoker = true) AS
  SELECT owner_id, id, version, jsonb_build_object('state', state, 'deleted', deleted) AS fields
  FROM study_plans;
GRANT SELECT ON sync_study_plans TO app_person;
