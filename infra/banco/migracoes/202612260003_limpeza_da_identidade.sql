-- Códigos, tokens e vínculos de autorização saem por prazo (ADR 0019).
-- Ameaça: a limpeza atravessa contas nas tabelas de login. O executor enxerga só datas e
-- vínculos, e o banco confere o prazo de novo, pelo relógio dele.

-- O vínculo não tinha data. Os que já existem ganham a hora da migração e ficam mais um dia.
ALTER TABLE identity.authorization_code_grant
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE identity."oauthAccessToken" ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity."oauthRefreshToken" ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.verification ENABLE ROW LEVEL SECURITY;

-- O login segue como antes: o papel do serviço vê e muda tudo.
CREATE POLICY servico ON identity."oauthAccessToken" TO app_service USING (true) WITH CHECK (true);
CREATE POLICY servico ON identity."oauthRefreshToken" TO app_service USING (true) WITH CHECK (true);
CREATE POLICY servico ON identity.verification TO app_service USING (true) WITH CHECK (true);

-- A leitura do executor mostra TODAS as linhas. O NOT EXISTS do vínculo roda com as regras
-- dele: um token escondido faria o vínculo em uso parecer livre.
CREATE POLICY limpeza_le ON identity."oauthAccessToken" FOR SELECT TO app_worker USING (true);
CREATE POLICY limpeza_le ON identity."oauthRefreshToken" FOR SELECT TO app_worker USING (true);
CREATE POLICY limpeza_le ON identity.verification FOR SELECT TO app_worker USING (true);
CREATE POLICY limpeza_le ON identity.authorization_code_grant FOR SELECT TO app_worker USING (true);

-- Apagar, só o que passou do prazo e de um dia de folga.
CREATE POLICY limpeza_apaga ON identity."oauthAccessToken" FOR DELETE TO app_worker
  USING ("expiresAt" < now() - interval '24 hours');
-- O renovado já trocado fica até vencer: é por ele que o reuso é percebido.
CREATE POLICY limpeza_apaga ON identity."oauthRefreshToken" FOR DELETE TO app_worker
  USING ("expiresAt" < now() - interval '24 hours');
CREATE POLICY limpeza_apaga ON identity.verification FOR DELETE TO app_worker
  USING ("expiresAt" < now() - interval '24 hours');
-- O vínculo, só quando nenhum token aponta para ele. O dia cobre a troca em andamento, em que
-- a biblioteca já consumiu o código e ainda não gravou os tokens.
CREATE POLICY limpeza_apaga ON identity.authorization_code_grant FOR DELETE TO app_worker USING (
  created_at < now() - interval '24 hours'
  AND NOT EXISTS (
    SELECT 1 FROM identity."oauthAccessToken" t
    WHERE t."authorizationCodeId" = authorization_code_grant.code_hash
  )
  AND NOT EXISTS (
    SELECT 1 FROM identity."oauthRefreshToken" t
    WHERE t."authorizationCodeId" = authorization_code_grant.code_hash
  )
);

-- `id` entra para apagar em lotes. Token, valor e dono ficam de fora. `code_hash` e
-- `authorizationCodeId` são o resumo do código: o executor vê o resumo, nunca o código. As
-- colunas de vínculo que o NOT EXISTS consulta já têm índice.
GRANT USAGE ON SCHEMA identity TO app_worker;
GRANT SELECT (id, "expiresAt", "authorizationCodeId"), DELETE
  ON identity."oauthAccessToken" TO app_worker;
GRANT SELECT (id, "expiresAt", "authorizationCodeId"), DELETE
  ON identity."oauthRefreshToken" TO app_worker;
GRANT SELECT (id, "expiresAt"), DELETE ON identity.verification TO app_worker;
GRANT SELECT (code_hash, created_at), DELETE ON identity.authorization_code_grant TO app_worker;
