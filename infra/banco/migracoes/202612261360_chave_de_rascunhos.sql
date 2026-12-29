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

-- O executor vê só o prazo e só apaga com um dia de folga; não lê conta, navegador nem chave.
CREATE POLICY limpeza_le ON draft_keys FOR SELECT TO app_worker USING (true);
CREATE POLICY limpeza_apaga ON draft_keys FOR DELETE TO app_worker
  USING (expires_at < now() - interval '24 hours');
GRANT SELECT (expires_at), DELETE ON draft_keys TO app_worker;
