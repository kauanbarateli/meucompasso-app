-- Ameaça: um token ainda válido conserva privilégios antigos. A concessão pertence
-- ao titular e é consultada em cada pedido; a revogação não depende do token.
CREATE TABLE identity.authorized_client (
  owner_id uuid NOT NULL REFERENCES identity."user" (id) ON DELETE CASCADE,
  client_id text NOT NULL REFERENCES identity."oauthClient" ("clientId") ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('mac', 'timbro', 'agente')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  revoked_at timestamptz,
  PRIMARY KEY (owner_id, client_id)
);
CREATE TABLE identity.client_capability (
  owner_id uuid NOT NULL,
  client_id text NOT NULL,
  capability text NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY (owner_id, client_id, capability),
  FOREIGN KEY (owner_id, client_id) REFERENCES identity.authorized_client (owner_id, client_id) ON DELETE CASCADE
);
ALTER TABLE identity.authorized_client ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.authorized_client FORCE ROW LEVEL SECURITY;
ALTER TABLE identity.client_capability ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.client_capability FORCE ROW LEVEL SECURITY;
-- O serviço de identidade é a única porta para essas tabelas, inacessíveis ao papel da pessoa.
CREATE POLICY service_clients ON identity.authorized_client TO app_service USING (true) WITH CHECK (true);
CREATE POLICY service_capabilities ON identity.client_capability TO app_service USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON identity.authorized_client, identity.client_capability TO app_service;
