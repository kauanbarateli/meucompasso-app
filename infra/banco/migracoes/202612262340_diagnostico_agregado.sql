-- Uso normal não guarda pedido ou referência de conta; só totais por operação e dia.
CREATE TABLE operation_diagnostics.usage_totals (
  day date NOT NULL,
  event text NOT NULL,
  name text NOT NULL,
  module text NOT NULL,
  channel text NOT NULL,
  code text NOT NULL,
  count bigint NOT NULL,
  duration_ms bigint NOT NULL,
  PRIMARY KEY (day, event, name, module, channel, code)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON operation_diagnostics.usage_totals TO app_worker;
GRANT SELECT ON operation_diagnostics.usage_totals TO app_backup_diagnostico;
