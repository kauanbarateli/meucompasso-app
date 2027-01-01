-- Agentes de fora por MCP (MC26-01, ADR 0125).
-- Ameaça: um programa de fora ler mais do que a pessoa marcou, continuar lendo depois de cortado,
-- ou repetir chamadas sem parar.

-- Os clientes são fixos: o cadastro aberto continua desligado. O retorno é o próprio computador,
-- com a porta que houver.
INSERT INTO identity."oauthClient" (
  "clientId", "name", "redirectUris", "tokenEndpointAuthMethod", "grantTypes", "responseTypes",
  "requirePKCE", "applicationType", "createdAt", "updatedAt"
)
SELECT c.id, c.nome, '["http://127.0.0.1/callback","http://localhost/callback"]', 'none',
       '["authorization_code","refresh_token"]', '["code"]', true, 'native', now(), now()
  FROM (VALUES ('agente-claude-code', 'Claude Code'), ('agente-codex', 'Codex')) AS c (id, nome);

-- Quantas chamadas cada agente fez no minuto e no dia correntes. Sai junto com a concessão.
CREATE TABLE identity.agent_call_rate (
  owner_id uuid NOT NULL,
  client_id text NOT NULL,
  minute_start timestamptz NOT NULL,
  minute_calls integer NOT NULL CHECK (minute_calls > 0),
  day date NOT NULL,
  day_calls integer NOT NULL CHECK (day_calls > 0),
  PRIMARY KEY (owner_id, client_id),
  FOREIGN KEY (owner_id, client_id)
    REFERENCES identity.authorized_client (owner_id, client_id) ON DELETE CASCADE
);
ALTER TABLE identity.agent_call_rate ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.agent_call_rate FORCE ROW LEVEL SECURITY;
CREATE POLICY servico ON identity.agent_call_rate TO app_service USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON identity.agent_call_rate TO app_service;

-- A pessoa vê o que cada agente pode ler, sem alcançar o esquema de identidade.
CREATE FUNCTION current_agent_capabilities()
  RETURNS TABLE (client_id text, capability text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT p.client_id, p.capability
      FROM identity.client_capability p
      JOIN identity.authorized_client a ON a.owner_id = p.owner_id AND a.client_id = p.client_id
      JOIN identity.approved_client_capability v
        ON v.owner_id = p.owner_id AND v.client_id = p.client_id AND v.capability = p.capability
     WHERE p.owner_id = public.current_owner_id() AND a.channel = 'agente' AND a.revoked_at IS NULL
     ORDER BY 1, 2
  $$;
REVOKE EXECUTE ON FUNCTION current_agent_capabilities() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION current_agent_capabilities() TO app_person;
