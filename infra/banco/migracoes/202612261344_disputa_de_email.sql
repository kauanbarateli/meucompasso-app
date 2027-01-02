-- Link temporário de recuperação para endereço ainda não confirmado.
CREATE TABLE identity.unconfirmed_recovery (
  token_hash text PRIMARY KEY CHECK (length(token_hash) = 43),
  owner_id uuid NOT NULL REFERENCES identity."user" (id) ON DELETE CASCADE,
  address_hash text NOT NULL CHECK (length(address_hash) = 43),
  expires_at timestamptz NOT NULL
);
CREATE INDEX unconfirmed_recovery_owner ON identity.unconfirmed_recovery (owner_id);
ALTER TABLE identity.unconfirmed_recovery ENABLE ROW LEVEL SECURITY;
CREATE POLICY servico ON identity.unconfirmed_recovery TO app_service USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, DELETE ON identity.unconfirmed_recovery TO app_service;

CREATE TABLE identity.separated_access (
  user_id uuid PRIMARY KEY REFERENCES identity."user" (id) ON DELETE CASCADE,
  separated_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  expired_at timestamptz,
  CHECK (expires_at > separated_at)
);
ALTER TABLE identity.separated_access ENABLE ROW LEVEL SECURITY;
CREATE POLICY servico ON identity.separated_access TO app_service USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON identity.separated_access TO app_service;

-- A marca, e não a forma do endereço interno, decide o que pode sair no perfil.
CREATE OR REPLACE FUNCTION current_owner_profile()
  RETURNS TABLE (name text, email text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT u.name, CASE WHEN EXISTS (SELECT 1 FROM identity.separated_access s WHERE s.user_id = u.id)
      THEN NULL ELSE u.email END
    FROM identity."user" u WHERE u.id = public.current_owner_id()
  $$;

CREATE FUNCTION identity.unconfirmed_recovery_owner(address text)
  RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT u.id FROM identity."user" u JOIN public.accounts a ON a.owner_id = u.id
    WHERE u.email = address AND NOT u."emailVerified"
      AND NOT EXISTS (SELECT 1 FROM identity.separated_access s WHERE s.user_id = u.id)
  $$;
REVOKE EXECUTE ON FUNCTION identity.unconfirmed_recovery_owner(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.unconfirmed_recovery_owner(text) TO app_service;

CREATE POLICY limpeza_le ON identity.unconfirmed_recovery FOR SELECT TO app_worker USING (true);
CREATE POLICY limpeza_apaga ON identity.unconfirmed_recovery FOR DELETE TO app_worker
  USING (expires_at < now() - interval '24 hours');
GRANT SELECT (token_hash, expires_at), DELETE ON identity.unconfirmed_recovery TO app_worker;
