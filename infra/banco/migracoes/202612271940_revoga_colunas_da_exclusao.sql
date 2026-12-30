-- A ameaça é conservar acesso direto aos horários e titulares da fila após retirar a política.
-- O executor toma e devolve a vez pelas funções restritas; a RLS já impede leitura direta.
-- REVOKE sobre a tabela não remove concessões feitas coluna por coluna.
REVOKE SELECT (owner_id, reason, stage, started_at, retry_at, claim_until, version, trace_id),
  UPDATE (retry_at, claim_until, version) ON public.account_erasures FROM app_worker;
