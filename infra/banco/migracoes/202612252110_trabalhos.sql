-- Execução da fila e limpeza por prazo.

-- O executor atravessa contas, então tem papel próprio, que só enxerga a fila. O trabalho em si
-- roda como `app_person`, preso ao titular dele.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_worker') THEN
    CREATE ROLE app_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT;
  END IF;
END
$$;
GRANT app_worker TO app_service WITH INHERIT FALSE, SET TRUE;
GRANT USAGE ON SCHEMA public TO app_worker;

ALTER TABLE jobs
  -- Hora marcada ou próxima tentativa. Vazio: assim que der.
  ADD COLUMN run_at timestamptz,
  ADD COLUMN connection_id uuid,
  ADD COLUMN attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN lease_until timestamptz,
  ADD COLUMN finished_at timestamptz,
  -- De uma falha só se guarda a classe, o código, a duração e a contagem. Nunca a mensagem.
  ADD COLUMN error_type text,
  ADD COLUMN error_code text,
  ADD COLUMN duration_ms integer,
  ADD CONSTRAINT jobs_status
    CHECK (status IN ('pending', 'running', 'done', 'failed', 'canceled'));

-- A escolha anda por módulo: milhares parados em um não entram na leitura dos outros.
CREATE INDEX jobs_vencidos ON jobs (kind, (coalesce(run_at, created_at)), id)
  WHERE status = 'pending';
CREATE INDEX jobs_por_conta ON jobs (connection_id, (coalesce(run_at, created_at)), id)
  WHERE connection_id IS NOT NULL AND status IN ('pending', 'running');
CREATE INDEX jobs_em_curso ON jobs (lease_until) WHERE status = 'running';

CREATE POLICY executor ON jobs TO app_worker USING (true) WITH CHECK (true);
GRANT SELECT, DELETE ON jobs TO app_worker;
GRANT UPDATE (status, attempts, version, lease_until, run_at, finished_at,
              error_type, error_code, duration_ms) ON jobs TO app_worker, app_person;

-- Limpeza por prazo: o executor vê só a data e apaga. Do conteúdo do recibo ele não lê nada.
CREATE POLICY limpeza_le ON operation_receipts FOR SELECT TO app_worker USING (true);
CREATE POLICY limpeza_apaga ON operation_receipts FOR DELETE TO app_worker USING (true);
GRANT SELECT (recorded_at), DELETE ON operation_receipts TO app_worker;
CREATE POLICY limpeza_le ON change_log FOR SELECT TO app_worker USING (true);
CREATE POLICY limpeza_apaga ON change_log FOR DELETE TO app_worker USING (true);
GRANT SELECT (changed_at), DELETE ON change_log TO app_worker;
-- Para percorrer os titulares quando um módulo tem excluídos a apagar de vez.
CREATE POLICY executor ON accounts FOR SELECT TO app_worker USING (true);
GRANT SELECT (owner_id) ON accounts TO app_worker;

-- Identificador usado não volta. Até aqui a prova era o diário, que passa a ser limpo por
-- prazo. Fica só titular, tipo e identificador, sem prazo e sem conteúdo.
CREATE TABLE used_identifiers (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY (owner_id, entity_type, entity_id)
);
INSERT INTO used_identifiers (owner_id, entity_type, entity_id)
  SELECT DISTINCT owner_id, entity_type, entity_id FROM change_log;

ALTER TABLE used_identifiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE used_identifiers FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON used_identifiers TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT ON used_identifiers TO app_person;
