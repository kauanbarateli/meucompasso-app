-- Interruptor por módulo e por conector (ADR 0076). O registro só cresce: o estado de um alvo é a
-- linha mais nova dele, e as anteriores dizem quem desligou, quando e por quê.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_operator') THEN
    CREATE ROLE app_operator NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;

CREATE SCHEMA operation_switches;
REVOKE ALL ON SCHEMA operation_switches FROM PUBLIC;
GRANT USAGE ON SCHEMA operation_switches TO app_service, app_worker, app_operator;

CREATE TABLE operation_switches.changes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('module', 'connector')),
  target text NOT NULL CHECK (target ~ '^[a-z0-9_-]{1,40}$'),
  enabled boolean NOT NULL,
  -- O motivo sai de uma lista; a anotação é livre e nunca aparece para quem usa o produto.
  reason text CHECK (reason IN ('defeito', 'manutencao', 'fornecedor', 'seguranca', 'cota')),
  note text NOT NULL CHECK (length(note) BETWEEN 1 AND 500),
  expected_return_at timestamptz,
  -- Apelido de quem opera: sem nome completo nem endereço.
  changed_by text NOT NULL CHECK (changed_by ~ '^[a-z0-9_.-]{2,40}$'),
  -- O banco preenche os dois: o papel de operação não tem permissão de escrever nestas colunas.
  database_user text NOT NULL DEFAULT session_user,
  changed_at timestamptz NOT NULL DEFAULT now(),
  -- Desligar pede motivo da lista e previsão de volta.
  CHECK (enabled OR (reason IS NOT NULL AND expected_return_at IS NOT NULL)),
  -- Baixar os dados e excluir a conta nunca são desligados.
  CHECK (kind <> 'module' OR target NOT IN ('conta', 'exportacao'))
);
CREATE INDEX switch_changes_by_target ON operation_switches.changes (kind, target, id DESC);

-- Um aviso por previsão vencida. Nova previsão é nova linha em changes, e pode avisar de novo.
CREATE TABLE operation_switches.overdue_alerts (
  change_id bigint PRIMARY KEY REFERENCES operation_switches.changes (id),
  alerted_at timestamptz NOT NULL
);

-- Ninguém altera nem apaga: o registro é o que aconteceu.
GRANT SELECT ON operation_switches.changes TO app_service, app_worker, app_operator;
GRANT INSERT (kind, target, enabled, reason, note, expected_return_at, changed_by)
  ON operation_switches.changes TO app_operator;
GRANT SELECT, INSERT ON operation_switches.overdue_alerts TO app_worker;
GRANT SELECT ON operation_switches.overdue_alerts TO app_operator;

-- A cópia de segurança lê pelo mesmo grupo sem login do diagnóstico (ADR 0064).
GRANT USAGE ON SCHEMA operation_switches TO app_backup_diagnostico;
GRANT SELECT ON ALL TABLES IN SCHEMA operation_switches TO app_backup_diagnostico;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA operation_switches TO app_backup_diagnostico;
