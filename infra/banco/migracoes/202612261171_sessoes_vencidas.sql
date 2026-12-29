-- O executor limpa só linhas vencidas e só enxerga id e prazo. O token segue no papel do serviço.
CREATE INDEX session_expiration ON identity."session" ("expiresAt");

ALTER TABLE identity."session" ENABLE ROW LEVEL SECURITY;
CREATE POLICY servico ON identity."session" TO app_service USING (true) WITH CHECK (true);
CREATE POLICY limpeza_le ON identity."session" FOR SELECT TO app_worker USING (true);
CREATE POLICY limpeza_apaga ON identity."session" FOR DELETE TO app_worker
  USING ("expiresAt" < now() - interval '24 hours');
GRANT SELECT (id, "expiresAt"), DELETE ON identity."session" TO app_worker;
