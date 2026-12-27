-- O canal de e-mail é independente da central e começa desligado.
ALTER TABLE notice_types ADD COLUMN email_enabled boolean NOT NULL DEFAULT false;

ALTER TABLE identity.email_outbox DROP CONSTRAINT email_outbox_kind_check;
ALTER TABLE identity.email_outbox ADD CONSTRAINT email_outbox_kind_check
  CHECK (kind IN ('confirmacao', 'troca', 'recuperacao', 'disputa', 'senha_trocada', 'email_trocado', 'aviso'));
ALTER TABLE identity.email_sent DROP CONSTRAINT email_sent_kind_check;
ALTER TABLE identity.email_sent ADD CONSTRAINT email_sent_kind_check
  CHECK (kind IN ('confirmacao', 'troca', 'recuperacao', 'disputa', 'senha_trocada', 'email_trocado', 'aviso'));

-- A intenção nasce junto com o toque e é transferida à fila na próxima visita já existente.
ALTER TABLE public.notices ADD COLUMN email_pending boolean NOT NULL DEFAULT false;
ALTER TABLE public.notices ADD COLUMN email_requested boolean NOT NULL DEFAULT false;
CREATE POLICY correio_le ON public.notices FOR SELECT TO app_worker USING (email_pending);
GRANT SELECT (owner_id, id, email_pending) ON public.notices TO app_worker;

CREATE OR REPLACE FUNCTION public.correio_pendente(momento timestamptz) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT EXISTS (
      SELECT FROM identity.email_outbox
      WHERE next_attempt_at <= momento AND (lease_until IS NULL OR lease_until <= momento)
    ) OR EXISTS (SELECT FROM public.notices WHERE email_pending)
  $$;
