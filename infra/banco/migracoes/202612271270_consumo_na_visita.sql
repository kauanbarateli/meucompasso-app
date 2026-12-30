-- A pessoa não lê a tabela privada nem escolhe a referência que será contada.
GRANT USAGE ON SCHEMA operation_diagnostics TO app_person, app_operator;
GRANT SELECT ON operation_diagnostics.account_usage TO app_operator;
CREATE FUNCTION operation_diagnostics.contar_visita(tipo text, dia date)
RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  INSERT INTO operation_diagnostics.account_usage (day, account_ref, event, count)
  SELECT dia, diagnostic_ref, tipo, 1 FROM public.accounts
  WHERE owner_id = public.current_owner_id() AND diagnostic_ref IS NOT NULL
    AND tipo IN ('consulta', 'comando')
  ON CONFLICT (day, account_ref, event) DO UPDATE
    SET count = operation_diagnostics.account_usage.count + 1;
$$;
REVOKE ALL ON FUNCTION operation_diagnostics.contar_visita(text, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION operation_diagnostics.contar_visita(text, date) TO app_person;
