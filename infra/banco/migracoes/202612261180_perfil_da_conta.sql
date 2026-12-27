-- Cada titular tem um perfil; os bytes da foto continuam no armazenamento privado.
CREATE TABLE account_profiles (
  owner_id uuid PRIMARY KEY REFERENCES accounts(owner_id) ON DELETE CASCADE,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  display_name text CHECK (display_name IS NULL OR length(display_name) BETWEEN 1 AND 100),
  photo_id uuid,
  links jsonb NOT NULL DEFAULT '[{"type":"portfolio","url":null},{"type":"linkedin","url":null},{"type":"instagram","url":null}]'::jsonb,
  changed_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  changed_channel text NOT NULL DEFAULT 'web',
  FOREIGN KEY (owner_id, photo_id) REFERENCES stored_objects(owner_id, id)
);
ALTER TABLE account_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_profiles FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON account_profiles TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON account_profiles TO app_person;
INSERT INTO account_profiles(owner_id) SELECT owner_id FROM accounts;
