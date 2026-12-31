-- A pessoa só encerra aparelhos da própria conta; o bloqueio também ordena o envio em curso.
CREATE FUNCTION public.end_current_device(cliente text, aparelho text) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE mudou integer;
BEGIN
  UPDATE identity.device SET ended_at = pg_catalog.now(), generation = generation + 1
   WHERE owner_id = public.current_owner_id() AND client_id = cliente AND id = aparelho AND ended_at IS NULL;
  GET DIAGNOSTICS mudou = ROW_COUNT;
  RETURN mudou = 1;
END $$;
REVOKE EXECUTE ON FUNCTION public.end_current_device(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.end_current_device(text, text) TO app_person;
