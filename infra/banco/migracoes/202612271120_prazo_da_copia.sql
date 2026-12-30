-- O teto vale também para transações abertas pela biblioteca de identidade.
ALTER ROLE app_service SET transaction_timeout = '20s';
GRANT USAGE ON SCHEMA recovery TO app_service;
GRANT EXECUTE ON FUNCTION recovery.write_blocked() TO app_service;

-- A leva adicionou tabelas depois da captura inicial; nenhuma pode ficar fora da cópia.
SELECT recovery.install();
