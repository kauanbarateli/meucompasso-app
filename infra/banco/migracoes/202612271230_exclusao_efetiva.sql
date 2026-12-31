-- A exclusão efetiva da conta (LG-02, ADR 0070).
--
-- Ameaça: a exclusão alcançar outra conta, parar no meio e deixar dado sem dono, ou a
-- desistência chegar depois que os dados começaram a sair. Motivo: a tela promete apagar depois
-- de sete dias. Limite: quem controla o processo do serviço controla todos os papéis dele; o que
-- o banco garante é que cada passo da exclusão enxerga uma conta só.

-- O papel próprio da exclusão: apaga, só na conta da transação. Herda o que a pessoa alcança,
-- e a pessoa não herda nada dele.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_eraser') THEN
    CREATE ROLE app_eraser NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT;
  END IF;
END
$$;
GRANT app_eraser TO app_service WITH INHERIT FALSE, SET TRUE;
GRANT app_person TO app_eraser WITH INHERIT TRUE, SET FALSE;

-- A etapa gravada. A linha sai junto com a conta.
CREATE TABLE public.account_erasures (
  owner_id uuid PRIMARY KEY REFERENCES public.accounts (owner_id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (reason IN ('pedido', 'separacao')),
  stage text NOT NULL DEFAULT 'marcador'
    CHECK (stage IN ('marcador', 'revogacoes', 'modulos', 'servico', 'conta')),
  started_at timestamptz NOT NULL,
  retry_at timestamptz NOT NULL,
  -- Um executor por vez. A versão muda a cada tomada: o atrasado não grava por cima.
  claim_until timestamptz,
  version integer NOT NULL DEFAULT 1,
  -- Liga os registros de uma exclusão sem dizer de quem ela é.
  trace_id uuid NOT NULL DEFAULT gen_random_uuid()
);
ALTER TABLE public.account_erasures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_erasures FORCE ROW LEVEL SECURITY;

-- Toda tabela com titular ganha a permissão e a política do papel. Uma tabela criada depois
-- precisa das duas linhas na própria migração: o teste da exclusão reprova quem esquecer.
DO $$
DECLARE
  tabela text;
BEGIN
  FOR tabela IN
    SELECT format('%I.%I', n.nspname, c.relname)
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_catalog.pg_attribute a
        ON a.attrelid = c.oid AND a.attname = 'owner_id' AND NOT a.attisdropped
     WHERE c.relkind IN ('r', 'p') AND c.relrowsecurity
       AND n.nspname IN ('public', 'connection_private')
  LOOP
    EXECUTE format('GRANT SELECT, DELETE ON %s TO app_eraser', tabela);
    EXECUTE format(
      'CREATE POLICY eliminacao ON %s TO app_eraser
         USING (owner_id = (SELECT public.current_owner_id()))
         WITH CHECK (owner_id = (SELECT public.current_owner_id()))',
      tabela
    );
  END LOOP;
END
$$;
GRANT USAGE ON SCHEMA connection_private TO app_eraser;
GRANT UPDATE ON public.account_erasures TO app_eraser;

-- Ameaça: quem usa o papel da pessoa apagar a conta sem senha e sem espera. A função passa a
-- ser só do papel da exclusão.
-- A função é de uma migração mais antiga, que uma junção de andares pode deixar para depois.
DO $$
BEGIN
  IF to_regprocedure('public.delete_current_account()') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.delete_current_account() FROM app_person;
    GRANT EXECUTE ON FUNCTION public.delete_current_account() TO app_eraser;
  END IF;
END
$$;

-- O executor vê quem está em exclusão e toma a vez. Ele não muda a etapa nem lê conteúdo.
GRANT SELECT (owner_id, reason, stage, started_at, retry_at, claim_until, version, trace_id),
  UPDATE (retry_at, claim_until, version)
  ON public.account_erasures TO app_worker;
CREATE POLICY executor ON public.account_erasures TO app_worker USING (true) WITH CHECK (true);

CREATE INDEX accounts_deletion_due_idx ON public.accounts (deletion_due_at)
  WHERE deletion_due_at IS NOT NULL;

-- Abre a exclusão de quem passou do prazo. O prazo é conferido de novo com a linha travada, e o
-- relógio do banco impede que um relógio adiantado do serviço apague antes da hora.
CREATE FUNCTION public.iniciar_exclusoes_vencidas(instante timestamptz) RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    WITH vencidas AS (
      SELECT c.owner_id FROM public.accounts c
       WHERE c.deletion_due_at < least(instante, clock_timestamp())
         AND NOT EXISTS (SELECT 1 FROM public.account_erasures e WHERE e.owner_id = c.owner_id)
       ORDER BY c.deletion_due_at
       LIMIT 100
       FOR UPDATE SKIP LOCKED
    ), novas AS (
      INSERT INTO public.account_erasures (owner_id, reason, started_at, retry_at)
      SELECT v.owner_id, 'pedido', instante, instante FROM vencidas v
      ON CONFLICT (owner_id) DO NOTHING
      RETURNING 1
    )
    SELECT count(*)::integer FROM novas
  $$;

-- Na mesma consulta que o executor já faz: em repouso, nenhuma ida a mais ao banco.
CREATE FUNCTION public.ha_exclusao_a_fazer(instante timestamptz) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT EXISTS (
      SELECT 1 FROM public.account_erasures e
       WHERE e.retry_at <= instante AND (e.claim_until IS NULL OR e.claim_until <= instante)
    ) OR EXISTS (
      SELECT 1 FROM public.accounts c
       WHERE c.deletion_due_at < least(instante, clock_timestamp())
         AND NOT EXISTS (SELECT 1 FROM public.account_erasures e WHERE e.owner_id = c.owner_id)
    )
  $$;

-- Só durante a etapa das revogações a fila atende uma conta em exclusão.
CREATE FUNCTION public.em_revogacao(titular uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT EXISTS (
      SELECT 1 FROM public.account_erasures e
       WHERE e.owner_id = titular AND e.stage = 'revogacoes'
    )
  $$;

-- A conta separada há trinta dias (MC03-03) não espera os sete. Só a conta da transação.
CREATE FUNCTION public.iniciar_exclusao_atual(motivo text, instante timestamptz) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  titular uuid := public.current_owner_id();
BEGIN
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

REVOKE ALL ON FUNCTION public.iniciar_exclusoes_vencidas(timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ha_exclusao_a_fazer(timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.em_revogacao(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.iniciar_exclusao_atual(text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.iniciar_exclusoes_vencidas(timestamptz) TO app_worker;
GRANT EXECUTE ON FUNCTION public.ha_exclusao_a_fazer(timestamptz) TO app_worker;
GRANT EXECUTE ON FUNCTION public.em_revogacao(uuid) TO app_worker;
GRANT EXECUTE ON FUNCTION public.iniciar_exclusao_atual(text, timestamptz) TO app_eraser;

-- Desistir deixa de valer no instante em que a exclusão começa, mesmo com o relógio de quem
-- pede atrás do relógio do executor.
CREATE OR REPLACE FUNCTION public.desistir_exclusao_atual(sessao uuid, instante timestamptz)
  RETURNS boolean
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
  IF EXISTS (SELECT 1 FROM public.account_erasures WHERE owner_id = titular) THEN
    RETURN false;
  END IF;
  IF NOT public.confirmar_sessao_atual(sessao, instante) THEN RETURN false; END IF;
  UPDATE identity.device SET last_contact_at = least(momento, last_contact_at + (momento - solicitado))
    WHERE owner_id = titular AND ended_at IS NULL
      AND last_contact_at > solicitado - interval '30 days';
  UPDATE public.accounts SET deletion_requested_at = NULL, deletion_due_at = NULL
    WHERE owner_id = titular;
  RETURN true;
END $$;

-- Depois de excluída, um app que volta precisa ouvir que a conta acabou, e não que deve entrar
-- de novo: é o que faz ele apagar a cópia local. Fica só o resumo de códigos que já não valem,
-- sem conta, até vencerem.
CREATE TABLE identity.deleted_account_tokens (
  token_hash text PRIMARY KEY,
  expires_at timestamptz NOT NULL
);
CREATE INDEX deleted_account_tokens_expiration ON identity.deleted_account_tokens (expires_at);
GRANT SELECT, INSERT ON identity.deleted_account_tokens TO app_service;
GRANT SELECT (token_hash, expires_at), DELETE ON identity.deleted_account_tokens TO app_worker;
