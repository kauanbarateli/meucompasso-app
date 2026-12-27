-- A limpeza em lotes precisa só do endereço físico, sem ler outros campos privados.
GRANT SELECT (ctid) ON private_access_attempts TO app_worker;
GRANT SELECT (ctid) ON private_access_epochs TO app_worker;
GRANT SELECT (ctid) ON private_access_passes TO app_worker;
