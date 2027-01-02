-- Os acertos da revisão da exclusão de conta (COR-LG-02, ADR 0070).

-- Os sete dias da revogação contam de quando ela começa, e não de quando a exclusão foi aberta:
-- um registro de exclusões fora do ar não pode gastar o prazo dela.
ALTER TABLE public.account_erasures ADD COLUMN revocation_started_at timestamptz;
UPDATE public.account_erasures SET revocation_started_at = now() WHERE stage <> 'marcador';

-- Ameaça: o executor, que roda sem titular, ler de quem é cada exclusão e as datas de pedido de
-- todas as contas. Ele deixa de alcançar a fila e a marca: toma a vez e a devolve por função.
CREATE FUNCTION public.tomar_exclusao(alvo uuid, agora timestamptz, ate timestamptz)
  RETURNS TABLE (titular uuid, etapa text, desde timestamptz, versao integer, rastro uuid)
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    UPDATE public.account_erasures SET claim_until = ate, version = version + 1
     WHERE owner_id = (
       SELECT e.owner_id FROM public.account_erasures e
        WHERE e.retry_at <= agora AND (e.claim_until IS NULL OR e.claim_until <= agora)
          AND (alvo IS NULL OR e.owner_id = alvo)
        ORDER BY e.retry_at, e.owner_id LIMIT 1 FOR UPDATE SKIP LOCKED
     )
    RETURNING owner_id, stage, coalesce(revocation_started_at, started_at), version, trace_id
  $$;
CREATE FUNCTION public.adiar_exclusao(alvo uuid, vista integer, quando timestamptz) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    UPDATE public.account_erasures
       SET retry_at = quando, claim_until = NULL, version = version + 1
     WHERE owner_id = alvo AND version = vista
  $$;
REVOKE ALL ON FUNCTION public.tomar_exclusao(uuid, timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.adiar_exclusao(uuid, integer, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tomar_exclusao(uuid, timestamptz, timestamptz) TO app_worker;
GRANT EXECUTE ON FUNCTION public.adiar_exclusao(uuid, integer, timestamptz) TO app_worker;
REVOKE SELECT, UPDATE ON public.account_erasures FROM app_worker;
DROP POLICY executor ON public.account_erasures;
REVOKE SELECT (deletion_requested_at) ON public.accounts FROM app_worker;

-- A linha é da conta, como as outras. O papel da pessoa continua sem permissão na tabela.
CREATE POLICY titular ON public.account_erasures TO app_person
  USING (owner_id = (SELECT public.current_owner_id()))
  WITH CHECK (owner_id = (SELECT public.current_owner_id()));

-- O serviço chama funções de `public` (conta ativa, referência de atividade, recuperação) e
-- nunca teve o uso do esquema. Continua sem permissão em nenhuma tabela dele, e as funções que
-- ignoram a segurança por linha só abrem a quem recebe a permissão de cada uma.
GRANT USAGE ON SCHEMA public TO app_service;

-- Ameaça: quem usa o papel da pessoa marcar ou desmarcar a exclusão sem senha, sem prazo ou
-- depois dele. As duas datas só mudam pelas funções.
REVOKE INSERT, UPDATE ON public.accounts FROM app_person;
GRANT INSERT (owner_id, version, timezone, created_at, declined_timezones, changed_at,
    changed_channel, diagnostic_ref),
  UPDATE (owner_id, version, timezone, created_at, declined_timezones, changed_at,
    changed_channel, diagnostic_ref)
  ON public.accounts TO app_person;

-- O pedido: a credencial que acabou de ser provada, travada até o fim, e sete dias de espera.
CREATE FUNCTION public.pedir_exclusao_atual(derivado text, sessao uuid, instante timestamptz)
  RETURNS timestamptz
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  prazo timestamptz := instante + interval '7 days';
BEGIN
  IF NOT public.confirmar_credencial_atual(derivado, sessao, instante) THEN RETURN NULL; END IF;
  UPDATE public.accounts SET deletion_requested_at = instante, deletion_due_at = prazo
   WHERE owner_id = public.current_owner_id() AND deletion_requested_at IS NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN prazo;
END $$;
REVOKE ALL ON FUNCTION public.pedir_exclusao_atual(text, uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pedir_exclusao_atual(text, uuid, timestamptz) TO app_person;

-- A conta separada só sai sem os sete dias depois dos trinta, conferidos aqui. Antes disso é
-- erro, e não "sem conta": quem chama não pode seguir apagando o acesso.
CREATE OR REPLACE FUNCTION public.iniciar_exclusao_atual(motivo text, instante timestamptz)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  titular uuid := public.current_owner_id();
BEGIN
  IF motivo = 'separacao' AND NOT EXISTS (
    SELECT 1 FROM identity.separated_access s
     WHERE s.user_id = titular AND s.expires_at <= least(instante, clock_timestamp())
  ) THEN
    RAISE EXCEPTION 'A conta separada ainda não fez trinta dias.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM 1 FROM public.accounts WHERE owner_id = titular FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.accounts
     SET deletion_requested_at = instante, deletion_due_at = instante + interval '1 microsecond'
   WHERE owner_id = titular AND deletion_requested_at IS NULL;
  INSERT INTO public.account_erasures (owner_id, reason, started_at, retry_at)
    VALUES (titular, motivo, instante, instante)
    ON CONFLICT (owner_id) DO NOTHING;
  RETURN true;
END $$;

-- O que o trabalho diário exclui: separadas há trinta dias cuja exclusão não foi aberta.
CREATE FUNCTION identity.separadas_vencidas(instante timestamptz, limite integer)
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT s.user_id FROM identity.separated_access s
     WHERE s.expires_at <= least(instante, clock_timestamp())
       AND NOT EXISTS (SELECT 1 FROM public.account_erasures e WHERE e.owner_id = s.user_id)
     ORDER BY s.expires_at LIMIT greatest(0, least(limite, 100))
  $$;
REVOKE ALL ON FUNCTION identity.separadas_vencidas(timestamptz, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.separadas_vencidas(timestamptz, integer) TO app_worker;

-- Recuperar a senha continua valendo durante a espera: quem a esqueceu precisa entrar para
-- desistir. Para quando o prazo acaba ou a exclusão começa. Trava a conta como a escrita.
CREATE FUNCTION public.conta_recuperavel(titular uuid, instante timestamptz) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE prazo timestamptz;
BEGIN
  SELECT deletion_due_at INTO prazo FROM public.accounts WHERE owner_id = titular FOR SHARE;
  IF EXISTS (SELECT 1 FROM public.account_erasures e WHERE e.owner_id = titular) THEN
    RETURN false;
  END IF;
  RETURN prazo IS NULL OR prazo > least(instante, clock_timestamp());
END $$;
REVOKE ALL ON FUNCTION public.conta_recuperavel(uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.conta_recuperavel(uuid, timestamptz) TO app_service;

-- O aviso por e-mail do pedido de exclusão.
ALTER TABLE identity.email_outbox DROP CONSTRAINT email_outbox_kind_check;
ALTER TABLE identity.email_outbox ADD CONSTRAINT email_outbox_kind_check
  CHECK (kind IN ('confirmacao', 'troca', 'recuperacao', 'disputa', 'senha_trocada',
    'email_trocado', 'aviso', 'exclusao'));
ALTER TABLE identity.email_sent DROP CONSTRAINT email_sent_kind_check;
ALTER TABLE identity.email_sent ADD CONSTRAINT email_sent_kind_check
  CHECK (kind IN ('confirmacao', 'troca', 'recuperacao', 'disputa', 'senha_trocada',
    'email_trocado', 'aviso', 'exclusao'));
