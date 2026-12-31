-- Conexões com serviços de fora (FN-07).

-- A credencial fica em esquema próprio, com papel próprio: o papel da pessoa não a alcança, e
-- uma consulta errada nela, ou a exportação, não tem como trazer segredo junto. O serviço
-- assume o papel só para ler e gravar, dentro da transação da pessoa.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_secrets') THEN
    CREATE ROLE app_secrets NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT;
  END IF;
END
$$;
GRANT app_secrets TO app_service WITH INHERIT FALSE, SET TRUE;
GRANT USAGE ON SCHEMA public TO app_secrets;

CREATE SCHEMA connection_private;
REVOKE ALL ON SCHEMA connection_private FROM PUBLIC;
GRANT USAGE ON SCHEMA connection_private TO app_secrets;

CREATE TABLE connection_private.connection_secrets (
  owner_id uuid NOT NULL REFERENCES public.accounts (owner_id),
  -- O identificador da conexão, ou o do pedido de autorização em curso.
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1,
  -- Qual chave cifrou. A chave mora no ambiente do serviço, nunca no banco.
  key_number integer NOT NULL CHECK (key_number > 0),
  -- Número de uso único, etiqueta e texto cifrado (AES-256-GCM).
  sealed bytea NOT NULL CHECK (octet_length(sealed) > 28),
  -- A vez de renovar: um só vai ao provedor.
  claim_id uuid,
  claim_until timestamptz,
  PRIMARY KEY (owner_id, id),
  CHECK ((claim_id IS NULL) = (claim_until IS NULL))
);
ALTER TABLE connection_private.connection_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE connection_private.connection_secrets FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON connection_private.connection_secrets TO app_secrets
  USING (owner_id = (SELECT public.current_owner_id()))
  WITH CHECK (owner_id = (SELECT public.current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON connection_private.connection_secrets TO app_secrets;

-- A conta conectada. Uma por identidade externa, titular e serviço, garantida aqui: duas
-- autorizações ao mesmo tempo não criam duas.
CREATE TABLE connections (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1,
  -- Sobe a cada autorização e a cada desconexão: resultado de uma anterior é descartado.
  generation integer NOT NULL DEFAULT 1,
  service text NOT NULL,
  -- Quem autorizou, como o provedor o identifica, e como a pessoa o lê.
  external_id text NOT NULL,
  label text NOT NULL,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'needs_reconnect', 'disconnected')),
  -- Código nosso, nunca texto do provedor.
  reason text CHECK (reason IN ('expired', 'refused', 'revoked')),
  needs_since timestamptz,
  connected_at timestamptz NOT NULL,
  -- A última atualização do conteúdo, e a falha temporária que veio depois dela.
  updated_at timestamptz,
  failed_at timestamptz,
  disconnected_at timestamptz,
  content_deleted_at timestamptz,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id),
  CONSTRAINT connections_identity UNIQUE (owner_id, service, external_id),
  CONSTRAINT connections_reason CHECK ((status = 'needs_reconnect') = (reason IS NOT NULL)),
  CONSTRAINT connections_needs CHECK ((status = 'needs_reconnect') = (needs_since IS NOT NULL)),
  CONSTRAINT connections_disconnected
    CHECK ((status = 'disconnected') = (disconnected_at IS NOT NULL))
);

-- O que foi concedido de fato, e nunca o que foi pedido.
CREATE TABLE connection_permissions (
  owner_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  permission text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY (owner_id, connection_id, permission),
  FOREIGN KEY (owner_id, connection_id) REFERENCES connections (owner_id, id)
);

-- A autorização aberta no navegador: vale uma vez, por 10 minutos, para a sessão que a pediu.
-- Do estado só fica o resumo; o verificador do PKCE fica cifrado em `connection_private`.
CREATE TABLE connection_requests (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1,
  service text NOT NULL,
  state_hash bytea NOT NULL UNIQUE CHECK (octet_length(state_hash) = 32),
  session_hash bytea NOT NULL CHECK (octet_length(session_hash) = 32),
  -- Numa reconexão, a conta que tem de voltar.
  connection_id uuid,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  -- O retorno chegou e a troca está em curso.
  consumed_at timestamptz,
  PRIMARY KEY (owner_id, id),
  CONSTRAINT connection_requests_expiry
    CHECK (expires_at > created_at AND expires_at <= created_at + interval '10 minutes'),
  -- Um retorno consumido ainda pode receber uma credencial depois de a conexão sair.
  FOREIGN KEY (owner_id, connection_id) REFERENCES connections (owner_id, id)
);

ALTER TABLE connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE connections FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON connections TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
ALTER TABLE connection_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE connection_permissions FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON connection_permissions TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
ALTER TABLE connection_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE connection_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON connection_requests TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON connections, connection_permissions, connection_requests
  TO app_person;

-- Só o próprio titular pode adiar ou concluir o encerramento de suas concessões.
CREATE TABLE connection_revocations (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  service text NOT NULL,
  external_id text NOT NULL,
  retry_count integer NOT NULL DEFAULT 0 CHECK (retry_count BETWEEN 0 AND 7),
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY (owner_id, id)
);
CREATE INDEX connection_revocations_por_identidade
  ON connection_revocations (owner_id, service, external_id);

-- Como nos aceites, o registro sai com a conta pela função de exclusão. O papel da pessoa
-- não tem DELETE em accounts nem neste registro, que bloqueia novas autorizações até lá.
CREATE TABLE connection_account_deletions (
  owner_id uuid PRIMARY KEY REFERENCES accounts (owner_id) ON DELETE CASCADE,
  version integer NOT NULL DEFAULT 1,
  started_at timestamptz NOT NULL
);

ALTER TABLE connection_revocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE connection_revocations FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON connection_revocations TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON connection_revocations TO app_person;

ALTER TABLE connection_account_deletions ENABLE ROW LEVEL SECURITY;
ALTER TABLE connection_account_deletions FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON connection_account_deletions TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT ON connection_account_deletions TO app_person;

-- O sucessor é gravado na transação que conclui o anterior. Só ao seu fim existe um trabalho vivo.
ALTER TABLE jobs ADD CONSTRAINT conexoes_um_trabalho_vivo
  EXCLUDE USING btree (owner_id WITH =, connection_id WITH =, entity_type WITH =)
  WHERE (kind = 'conexoes' AND connection_id IS NOT NULL AND status IN ('pending', 'running'))
  DEFERRABLE INITIALLY DEFERRED;
