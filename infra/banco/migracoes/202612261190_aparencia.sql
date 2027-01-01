CREATE TABLE appearance (
  owner_id uuid PRIMARY KEY REFERENCES accounts (owner_id) ON DELETE CASCADE,
  theme text NOT NULL CHECK (theme IN ('sistema', 'claro', 'grafite')),
  transparency boolean NOT NULL,
  reduce_motion boolean NOT NULL,
  version integer NOT NULL CHECK (version > 1),
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL
);
ALTER TABLE appearance ENABLE ROW LEVEL SECURITY;
ALTER TABLE appearance FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON appearance TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE ON appearance TO app_person;
