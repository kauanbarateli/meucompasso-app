-- A chave só serve ao próprio titular. O texto do rascunho nunca chega ao serviço.
CREATE TABLE draft_keys (
  owner_id uuid PRIMARY KEY REFERENCES accounts (owner_id) ON DELETE CASCADE,
  version integer NOT NULL DEFAULT 1,
  key_bytes bytea NOT NULL CHECK (octet_length(key_bytes) = 32)
);
ALTER TABLE draft_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE draft_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON draft_keys TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT ON draft_keys TO app_person;
