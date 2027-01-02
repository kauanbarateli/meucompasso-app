-- A referência é a mesma de diagnóstico; o papel de operação não acessa sua correspondência.
CREATE TABLE operation_diagnostics.account_usage (
  day date NOT NULL,
  account_ref uuid NOT NULL,
  event text NOT NULL CHECK (event IN ('consulta', 'comando')),
  count bigint NOT NULL CHECK (count > 0),
  PRIMARY KEY (day, account_ref, event)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON operation_diagnostics.account_usage TO app_worker;
GRANT SELECT ON operation_diagnostics.account_usage TO app_backup_diagnostico;
