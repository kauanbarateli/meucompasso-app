-- O link só existe na caixa de e-mail e na memória de quem o usa. No banco fica o resumo.
CREATE TABLE identity.password_recovery (
  token_hash text PRIMARY KEY CHECK (length(token_hash) = 43),
  owner_id uuid NOT NULL REFERENCES public.accounts (owner_id) ON DELETE CASCADE
    REFERENCES identity."user" (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX password_recovery_owner ON identity.password_recovery (owner_id);
CREATE INDEX password_recovery_expiration ON identity.password_recovery (expires_at);
GRANT SELECT, INSERT, DELETE ON identity.password_recovery TO app_service;

ALTER TABLE identity.password_recovery ENABLE ROW LEVEL SECURITY;
CREATE POLICY servico ON identity.password_recovery TO app_service USING (true) WITH CHECK (true);
CREATE POLICY limpeza_le ON identity.password_recovery FOR SELECT TO app_worker USING (true);
CREATE POLICY limpeza_apaga ON identity.password_recovery FOR DELETE TO app_worker
  USING (expires_at < now() - interval '24 hours');
GRANT SELECT (token_hash, expires_at), DELETE ON identity.password_recovery TO app_worker;

-- A identidade conhece o e-mail, mas não ganha leitura sobre a tabela de contas. Um acesso que
-- ainda não virou conta ou cuja conta foi excluída não pode receber recuperação.
CREATE FUNCTION identity.recovery_owner(address text)
  RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT u.id FROM identity."user" u JOIN public.accounts a ON a.owner_id = u.id
    WHERE u.email = address AND u."emailVerified"
  $$;
REVOKE EXECUTE ON FUNCTION identity.recovery_owner(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.recovery_owner(text) TO app_service;
