-- A fila de envio (ADR 0063). O link e o código só existem cifrados, e a linha some quando a
-- mensagem sai, é recusada ou vence. Endereço, fora da cifra, só como resumo.
CREATE TABLE identity.email_outbox (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES public.accounts (owner_id) ON DELETE CASCADE
    REFERENCES identity."user" (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('confirmacao', 'recuperacao', 'senha_trocada', 'email_trocado')),
  address_hash text NOT NULL CHECK (length(address_hash) = 43),
  sealed bytea NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL,
  lease_until timestamptz,
  -- Cresce a cada tomada: quem perdeu a posse não grava mais por cima.
  lease_number integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  -- A ordem de chegada: o pedido mais novo tira o mais antigo que ainda não saiu.
  queued_order bigint GENERATED ALWAYS AS IDENTITY
);
CREATE INDEX email_outbox_due ON identity.email_outbox (next_attempt_at);
CREATE INDEX email_outbox_owner ON identity.email_outbox (owner_id, kind);
CREATE INDEX email_outbox_expiration ON identity.email_outbox (expires_at);

-- O que saiu no último dia, para os limites por endereço. Da recuperação fica o resumo do token,
-- o mesmo de password_recovery: só o link que ainda vale conta na hora.
CREATE TABLE identity.email_sent (
  id uuid PRIMARY KEY,
  address_hash text NOT NULL CHECK (length(address_hash) = 43),
  kind text NOT NULL CHECK (kind IN ('confirmacao', 'recuperacao', 'senha_trocada', 'email_trocado')),
  link_hash text CHECK (length(link_hash) = 43),
  sent_at timestamptz NOT NULL
);
CREATE INDEX email_sent_address ON identity.email_sent (address_hash, sent_at);
CREATE INDEX email_sent_age ON identity.email_sent (sent_at);

CREATE TABLE identity.email_suppression (
  address_hash text PRIMARY KEY CHECK (length(address_hash) = 43),
  reason text NOT NULL CHECK (reason IN ('devolvido', 'reclamacao')),
  expires_at timestamptz NOT NULL
);
CREATE INDEX email_suppression_expiration ON identity.email_suppression (expires_at);

-- A contagem do dia, sem endereço nem titular.
CREATE TABLE identity.email_count (
  day date NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('enviado', 'devolvido', 'reclamacao', 'desistencia', 'suprimido', 'limite_do_dia')),
  total bigint NOT NULL,
  PRIMARY KEY (day, outcome)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON identity.email_outbox, identity.email_suppression,
  identity.email_count TO app_service;
GRANT SELECT, INSERT, DELETE ON identity.email_sent TO app_service;

ALTER TABLE identity.email_outbox ENABLE ROW LEVEL SECURITY;
CREATE POLICY servico ON identity.email_outbox TO app_service USING (true) WITH CHECK (true);
CREATE POLICY limpeza_le ON identity.email_outbox FOR SELECT TO app_worker USING (true);
CREATE POLICY limpeza_apaga ON identity.email_outbox FOR DELETE TO app_worker
  USING (expires_at < now() - interval '24 hours');
GRANT SELECT (id, expires_at), DELETE ON identity.email_outbox TO app_worker;

ALTER TABLE identity.email_sent ENABLE ROW LEVEL SECURITY;
CREATE POLICY servico ON identity.email_sent TO app_service USING (true) WITH CHECK (true);
CREATE POLICY limpeza_le ON identity.email_sent FOR SELECT TO app_worker USING (true);
CREATE POLICY limpeza_apaga ON identity.email_sent FOR DELETE TO app_worker
  USING (sent_at < now() - interval '24 hours');
GRANT SELECT (id, sent_at), DELETE ON identity.email_sent TO app_worker;

ALTER TABLE identity.email_suppression ENABLE ROW LEVEL SECURITY;
CREATE POLICY servico ON identity.email_suppression TO app_service USING (true) WITH CHECK (true);
CREATE POLICY limpeza_le ON identity.email_suppression FOR SELECT TO app_worker USING (true);
CREATE POLICY limpeza_apaga ON identity.email_suppression FOR DELETE TO app_worker
  USING (expires_at < now() - interval '24 hours');
GRANT SELECT (address_hash, expires_at), DELETE ON identity.email_suppression TO app_worker;

ALTER TABLE identity.email_count ENABLE ROW LEVEL SECURITY;
CREATE POLICY servico ON identity.email_count TO app_service USING (true) WITH CHECK (true);

-- De quem é o endereço, se é de uma conta que existe. A identidade não ganha leitura das contas.
CREATE FUNCTION identity.email_owner(address text)
  RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT u.id FROM identity."user" u JOIN public.accounts a ON a.owner_id = u.id
    WHERE u.email = address
  $$;
REVOKE EXECUTE ON FUNCTION identity.email_owner(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.email_owner(text) TO app_service;
