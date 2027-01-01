-- O prazo é guardado também pelo banco: com código ou relógio errados no processo, o executor
-- não apaga antes da hora. Em horas, para não depender do fuso da sessão.
DROP POLICY limpeza_apaga ON operation_receipts;
CREATE POLICY limpeza_apaga ON operation_receipts FOR DELETE TO app_worker
  USING (recorded_at < now() - interval '2160 hours');
DROP POLICY limpeza_apaga ON change_log;
CREATE POLICY limpeza_apaga ON change_log FOR DELETE TO app_worker
  USING (changed_at < now() - interval '2160 hours');

-- Na fila, o executor lê e muda, mas só apaga o que terminou e passou do prazo.
DROP POLICY executor ON jobs;
CREATE POLICY executor_le ON jobs FOR SELECT TO app_worker USING (true);
CREATE POLICY executor_muda ON jobs FOR UPDATE TO app_worker USING (true) WITH CHECK (true);
CREATE POLICY limpeza_apaga ON jobs FOR DELETE TO app_worker USING (
  (status IN ('done', 'canceled') AND finished_at < now() - interval '720 hours')
  OR (status = 'failed' AND finished_at < now() - interval '2160 hours')
);

-- Para apontar uma falha só: o identificador do trabalho pode se repetir entre contas.
ALTER TABLE jobs ADD COLUMN seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE;
