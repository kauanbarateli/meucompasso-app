CREATE TABLE panel_profiles (
  owner_id uuid PRIMARY KEY REFERENCES accounts (owner_id) ON DELETE CASCADE,
  state text NOT NULL CHECK (length(state) <= 100000),
  version integer NOT NULL CHECK (version > 1),
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL
);
ALTER TABLE panel_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE panel_profiles FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON panel_profiles TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON panel_profiles TO app_person;
CREATE VIEW sync_panel_profiles WITH (security_invoker = true) AS
  SELECT owner_id, '01990000-0000-7000-8000-000000000002'::uuid AS id, version,
         jsonb_build_object('state', state) AS fields FROM panel_profiles;
GRANT SELECT ON sync_panel_profiles TO app_person;
