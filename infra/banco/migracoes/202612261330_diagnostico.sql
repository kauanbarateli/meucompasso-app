-- A correspondência some quando a conta sai. O papel de operação só tem
-- SELECT(owner_id) em accounts, sem direito de ler diagnostic_ref.
ALTER TABLE public.accounts ADD COLUMN diagnostic_ref uuid DEFAULT gen_random_uuid();

-- A cópia recebe a leitura somente quando seu papel ingressa neste grupo sem login.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_backup_diagnostico') THEN
    CREATE ROLE app_backup_diagnostico NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;

CREATE SCHEMA operation_diagnostics;
REVOKE ALL ON SCHEMA operation_diagnostics FROM PUBLIC;
GRANT USAGE ON SCHEMA operation_diagnostics TO app_worker, app_backup_diagnostico;

CREATE TABLE operation_diagnostics.events (
  request_id uuid NOT NULL,
  event text NOT NULL,
  code text NOT NULL,
  observed_at timestamptz NOT NULL,
  server_error boolean NOT NULL,
  record jsonb NOT NULL,
  PRIMARY KEY (request_id, event),
  CHECK (jsonb_typeof(record) = 'object' AND
    record - ARRAY['evento','nome','canal','codigo','duracao_ms','request_id','contagem',
      'falha','modulo','arquivo','versao','account_ref','tela'] = '{}'::jsonb),
  CHECK (NOT (record ? 'falha') OR
    (jsonb_typeof(record->'falha') = 'object' AND
      (record->'falha') - ARRAY['tipo','sqlstate'] = '{}'::jsonb))
);

CREATE INDEX diagnostic_events_by_time ON operation_diagnostics.events (observed_at);
CREATE INDEX diagnostic_errors_by_time
  ON operation_diagnostics.events (observed_at) WHERE server_error;

CREATE TABLE operation_diagnostics.episodes (
  code text PRIMARY KEY CHECK (code IN ('erros_do_servidor', 'fila_atrasada')),
  active boolean NOT NULL DEFAULT false
);
INSERT INTO operation_diagnostics.episodes (code) VALUES ('erros_do_servidor'), ('fila_atrasada');

CREATE TABLE operation_diagnostics.alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL REFERENCES operation_diagnostics.episodes (code),
  count integer NOT NULL CHECK (count > 0),
  observed_at timestamptz NOT NULL
);
CREATE INDEX diagnostic_alerts_by_time ON operation_diagnostics.alerts (observed_at);

GRANT SELECT, INSERT, DELETE ON operation_diagnostics.events TO app_worker;
GRANT SELECT, UPDATE (active) ON operation_diagnostics.episodes TO app_worker;
GRANT SELECT, INSERT, DELETE ON operation_diagnostics.alerts TO app_worker;
GRANT SELECT ON operation_diagnostics.events, operation_diagnostics.episodes, operation_diagnostics.alerts TO app_backup_diagnostico;
