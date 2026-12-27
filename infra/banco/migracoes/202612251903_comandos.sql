-- Uma linha por titular. Quem grava a bloqueia até confirmar, e por isso o número de
-- mudança cresce na ordem em que as transações aparecem para quem lê.
CREATE TABLE change_counters (
  owner_id uuid PRIMARY KEY REFERENCES accounts (owner_id),
  version integer NOT NULL DEFAULT 1,
  last_change bigint NOT NULL DEFAULT 0
);

CREATE TABLE operation_receipts (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  operation_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1,
  -- Resumo com chave do conteúdo enviado; o conteúdo não se reconstrói a partir dele.
  digest bytea NOT NULL,
  command text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  result text NOT NULL CHECK (result IN ('applied', 'conflict', 'rejected')),
  entity_version integer,
  change_number bigint,
  channel text NOT NULL,
  client_id text NOT NULL,
  receipt jsonb NOT NULL,
  recorded_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, operation_id)
);
CREATE INDEX operation_receipts_por_data ON operation_receipts (owner_id, recorded_at);

-- Só tipo, identificador, versão e operação. Quem lê busca o estado atual.
CREATE TABLE change_log (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  change_number bigint NOT NULL,
  version integer NOT NULL DEFAULT 1,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  entity_version integer NOT NULL,
  operation_id uuid NOT NULL,
  changed_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, change_number)
);
CREATE INDEX change_log_por_data ON change_log (owner_id, changed_at);

CREATE TABLE jobs (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1,
  kind text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, id)
);

ALTER TABLE change_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE change_counters FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON change_counters TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));

ALTER TABLE operation_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE operation_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON operation_receipts TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));

ALTER TABLE change_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE change_log FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON change_log TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));

ALTER TABLE jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON jobs TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));

GRANT SELECT, INSERT, UPDATE ON change_counters TO app_person;
-- Recibo e diário não se corrigem. A limpeza por prazo é de FN-04.
GRANT SELECT, INSERT ON operation_receipts, change_log, jobs TO app_person;
