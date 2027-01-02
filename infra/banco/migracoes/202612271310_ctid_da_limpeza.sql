-- A limpeza em lotes identifica linhas sem ler o conteúdo privado.
GRANT SELECT (ctid) ON draft_keys TO app_worker;
GRANT SELECT (ctid) ON operation_receipts TO app_worker;
GRANT SELECT (ctid) ON change_log TO app_worker;
