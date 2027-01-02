-- As duas marcas nascem e saem juntas. Nenhum dado é apagado durante a espera.
ALTER TABLE accounts
  ADD COLUMN deletion_requested_at timestamptz,
  ADD COLUMN deletion_due_at timestamptz,
  ADD CONSTRAINT accounts_deletion_dates CHECK (
    (deletion_requested_at IS NULL AND deletion_due_at IS NULL)
    OR (deletion_requested_at IS NOT NULL AND deletion_due_at IS NOT NULL
        AND deletion_due_at > deletion_requested_at)
  );

-- O tomador vê somente esta marca, além do identificador que já lia.
GRANT SELECT (deletion_requested_at) ON accounts TO app_worker;

-- A desistência e o pedido só podem alterar as marcas da própria conta.
GRANT UPDATE (deletion_requested_at, deletion_due_at) ON accounts TO app_person;

-- Reconfere a credencial depois da prova de senha, com a linha travada até confirmar o pedido.
CREATE FUNCTION public.confirmar_sessao_atual(sessao uuid, instante timestamptz) RETURNS boolean
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT EXISTS (
      SELECT 1 FROM identity."session" s
      WHERE s.id = sessao AND s."userId" = public.current_owner_id()
        AND s."expiresAt" > greatest(instante, clock_timestamp()) FOR SHARE
    )
  $$;
CREATE FUNCTION public.confirmar_credencial_atual(derivado text, sessao uuid, instante timestamptz) RETURNS boolean
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT EXISTS (
      SELECT 1 FROM identity.account c
      WHERE c."userId" = public.current_owner_id() AND c."providerId" = 'credential'
        AND c.password = derivado FOR SHARE
    ) AND public.confirmar_sessao_atual(sessao, instante)
  $$;
REVOKE ALL ON FUNCTION public.confirmar_sessao_atual(uuid, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.confirmar_credencial_atual(text, uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.confirmar_sessao_atual(uuid, timestamptz) TO app_person;
GRANT EXECUTE ON FUNCTION public.confirmar_credencial_atual(text, uuid, timestamptz) TO app_person;

-- O ajuste e a retirada das marcas são uma só operação, uma vez e só para este titular.
CREATE FUNCTION public.desistir_exclusao_atual(sessao uuid, instante timestamptz) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  titular uuid := public.current_owner_id();
  solicitado timestamptz;
  prazo timestamptz;
  momento timestamptz := least(instante, clock_timestamp());
BEGIN
  SELECT deletion_requested_at, deletion_due_at INTO solicitado, prazo
    FROM public.accounts WHERE owner_id = titular FOR UPDATE;
  IF solicitado IS NULL OR momento < solicitado OR momento > prazo THEN RETURN false; END IF;
  IF NOT public.confirmar_sessao_atual(sessao, instante) THEN RETURN false; END IF;
  UPDATE identity.device SET last_contact_at = least(momento, last_contact_at + (momento - solicitado))
    WHERE owner_id = titular AND ended_at IS NULL
      AND last_contact_at > solicitado - interval '30 days';
  UPDATE public.accounts SET deletion_requested_at = NULL, deletion_due_at = NULL
    WHERE owner_id = titular;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.desistir_exclusao_atual(uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.desistir_exclusao_atual(uuid, timestamptz) TO app_person;

-- A limpeza toma a conta antes da linha que apagaria, como a suspensão e as demais escritas.
CREATE FUNCTION public.conta_ativa_para_limpeza(titular uuid) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE ativa boolean;
BEGIN
  SELECT deletion_requested_at IS NULL INTO ativa FROM public.accounts
    WHERE owner_id = titular FOR SHARE;
  RETURN coalesce(ativa, true);
END $$;
REVOKE ALL ON FUNCTION public.conta_ativa_para_limpeza(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.conta_ativa_para_limpeza(uuid) TO app_worker, app_service;

-- A renovação só consulta; o uso do acesso decide sob a trava da transação da pessoa.
CREATE FUNCTION public.conta_ativa_para_renovacao(titular uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT deletion_requested_at IS NULL FROM public.accounts WHERE owner_id = titular), true)
$$;
REVOKE ALL ON FUNCTION public.conta_ativa_para_renovacao(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.conta_ativa_para_renovacao(uuid) TO app_service;

-- Durante a espera, um aparelho conserva a referência de inatividade que tinha ao suspender.
CREATE FUNCTION public.referencia_atividade(titular uuid, instante timestamptz) RETURNS timestamptz
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE referencia timestamptz;
BEGIN
  SELECT coalesce(deletion_requested_at, instante) INTO referencia FROM public.accounts
    WHERE owner_id = titular FOR SHARE;
  RETURN coalesce(referencia, instante);
END $$;
REVOKE ALL ON FUNCTION public.referencia_atividade(uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.referencia_atividade(uuid, timestamptz) TO app_service;

CREATE POLICY suspensao_limpeza ON public.operation_receipts AS RESTRICTIVE
  FOR DELETE TO app_worker USING (public.conta_ativa_para_limpeza(owner_id));
CREATE POLICY suspensao_limpeza ON public.change_log AS RESTRICTIVE
  FOR DELETE TO app_worker USING (public.conta_ativa_para_limpeza(owner_id));
CREATE POLICY suspensao_limpeza ON public.jobs AS RESTRICTIVE
  FOR DELETE TO app_worker USING (public.conta_ativa_para_limpeza(owner_id));
CREATE POLICY suspensao_limpeza ON identity."session" AS RESTRICTIVE
  FOR DELETE TO app_worker USING (public.conta_ativa_para_limpeza("userId"));
CREATE POLICY suspensao_limpeza ON identity."oauthAccessToken" AS RESTRICTIVE
  FOR DELETE TO app_worker USING (public.conta_ativa_para_limpeza("userId"));
CREATE POLICY suspensao_limpeza ON identity."oauthRefreshToken" AS RESTRICTIVE
  FOR DELETE TO app_worker USING (public.conta_ativa_para_limpeza("userId"));
CREATE POLICY suspensao_limpeza ON identity.authorization_code_grant AS RESTRICTIVE
  FOR DELETE TO app_worker USING (public.conta_ativa_para_limpeza(owner_id));
CREATE POLICY suspensao_limpeza ON identity.password_recovery AS RESTRICTIVE
  FOR DELETE TO app_worker USING (public.conta_ativa_para_limpeza(owner_id));

-- Respostas de renovação ainda não são descartadas durante a espera reversível.
CREATE OR REPLACE FUNCTION identity.discard_rotation_copies() RETURNS bigint
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    WITH apagadas AS (
      UPDATE identity."oauthRefreshToken" SET "rotationReplayResponse" = NULL
       WHERE "rotationReplayResponse" IS NOT NULL AND "rotationReplayExpiresAt" < pg_catalog.now()
         AND public.conta_ativa_para_limpeza("userId")
      RETURNING 1
    )
    SELECT pg_catalog.count(*) FROM apagadas
  $$;
