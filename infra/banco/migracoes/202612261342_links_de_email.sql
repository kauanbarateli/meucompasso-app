-- Tokens e códigos não são guardados em claro; o serviço é a única porta de escrita.
CREATE TABLE identity.email_confirmation (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES identity."user" (id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE CHECK (length(token_hash) = 43),
  code_hash text NOT NULL CHECK (length(code_hash) = 43),
  address_hash text NOT NULL CHECK (length(address_hash) = 43),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  CHECK (expires_at > created_at)
);
CREATE INDEX email_confirmation_owner ON identity.email_confirmation (owner_id);
CREATE INDEX email_confirmation_expiration ON identity.email_confirmation (expires_at);
ALTER TABLE identity.email_confirmation ENABLE ROW LEVEL SECURITY;
CREATE POLICY servico ON identity.email_confirmation TO app_service USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON identity.email_confirmation TO app_service;

-- O limite não pode desaparecer quando um link é invalidado por troca de endereço.
CREATE TABLE identity.email_delivery_rate (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  address_hash text NOT NULL CHECK (length(address_hash) = 43),
  kind text NOT NULL CHECK (kind IN ('confirmacao', 'troca', 'disputa')),
  created_at timestamptz NOT NULL
);
CREATE INDEX email_delivery_rate_address ON identity.email_delivery_rate (kind, address_hash, created_at);
ALTER TABLE identity.email_delivery_rate ENABLE ROW LEVEL SECURITY;
CREATE POLICY servico ON identity.email_delivery_rate TO app_service USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, DELETE ON identity.email_delivery_rate TO app_service;

CREATE POLICY limpeza_le ON identity.email_confirmation FOR SELECT TO app_worker USING (true);
CREATE POLICY limpeza_apaga ON identity.email_confirmation FOR DELETE TO app_worker
  USING (expires_at < now() - interval '24 hours');
GRANT SELECT (token_hash, expires_at), DELETE ON identity.email_confirmation TO app_worker;
CREATE POLICY limpeza_le ON identity.email_delivery_rate FOR SELECT TO app_worker USING (true);
CREATE POLICY limpeza_apaga ON identity.email_delivery_rate FOR DELETE TO app_worker
  USING (created_at < now() - interval '25 hours');
GRANT SELECT (id, created_at), DELETE ON identity.email_delivery_rate TO app_worker;
