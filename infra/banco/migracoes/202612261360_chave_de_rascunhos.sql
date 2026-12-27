-- O navegador é aleatório e não identifica uma conta; o banco guarda somente o resumo.
CREATE TABLE draft_keys (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id) ON DELETE CASCADE,
  browser_hash text NOT NULL CHECK (browser_hash ~ '^[A-Za-z0-9_-]{43}$'),
  version integer NOT NULL DEFAULT 1,
  key_bytes bytea NOT NULL CHECK (octet_length(key_bytes) = 32),
  trusted boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, browser_hash)
);
ALTER TABLE draft_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE draft_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON draft_keys TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE ON draft_keys TO app_person;
