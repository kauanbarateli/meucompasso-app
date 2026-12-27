-- A fila geral precisa somente saber se há correio vencido, sem ler titulares ou mensagens.
CREATE FUNCTION public.correio_pendente(momento timestamptz) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT EXISTS (
      SELECT FROM identity.email_outbox
      WHERE next_attempt_at <= momento AND (lease_until IS NULL OR lease_until <= momento)
    )
  $$;
REVOKE ALL ON FUNCTION public.correio_pendente(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.correio_pendente(timestamptz) TO app_worker;
