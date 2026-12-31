-- Ao perder a conexão, nenhuma origem ou conteúdo pessoal permanece na operação em dúvida.
CREATE FUNCTION public.limpar_operacao_da_conexao(conteudo jsonb) RETURNS jsonb
  LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
    SELECT conteudo || jsonb_build_object(
      'title', 'Evento indisponível', 'account', 'Conta desligada',
      'target', '{}', 'destination', 'Agenda indisponível', 'changes', '[]'::jsonb,
      'consequence', 'A conta foi desligada antes de confirmarmos.', 'observed_version', NULL)
  $$;

CREATE FUNCTION public.limpar_alteracao_clickup(conteudo jsonb) RETURNS jsonb
  LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
    SELECT conteudo || jsonb_build_object(
      'title', 'Tarefa indisponível', 'account', 'Conta desligada',
      'target', '', 'destination', '', 'changes', '[]'::jsonb,
      'consequence', 'A conta foi desligada antes de confirmarmos.', 'observed_version', NULL)
  $$;

ALTER TABLE external_operations DROP CONSTRAINT external_operations_reason;
ALTER TABLE external_operations ADD CONSTRAINT external_operations_reason CHECK (reason IN (
  'version_changed', 'rate_limited', 'not_applied', 'confirmation_expired', 'proposed_again',
  'closed_by_person', 'abandoned', 'no_permission', 'list_changed', 'rejected', 'rechecking',
  'attachment_unavailable', 'invalid_message', 'account_disconnected'
));

CREATE OR REPLACE FUNCTION guard_external_operation() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog
  AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'proposed' THEN
      RAISE EXCEPTION USING ERRCODE = 'check_violation',
        CONSTRAINT = 'external_operations_transition',
        MESSAGE = 'an external operation starts as proposed';
    END IF;
    NEW.revision := 1;
    RETURN NEW;
  END IF;

  IF (NEW.owner_id, NEW.id, NEW.kind, NEW.provider, NEW.connection_id)
       IS DISTINCT FROM (OLD.owner_id, OLD.id, OLD.kind, OLD.provider, OLD.connection_id)
     OR (NEW.status <> OLD.status AND (OLD.status, NEW.status) NOT IN (
       ('proposed', 'confirmed'), ('proposed', 'canceled'), ('proposed', 'refused'),
       ('confirmed', 'executing'), ('confirmed', 'canceled'),
       ('executing', 'done'), ('executing', 'proposed'), ('executing', 'refused'),
       ('executing', 'uncertain'),
       ('uncertain', 'done'), ('uncertain', 'proposed'), ('uncertain', 'manual_review'),
       ('manual_review', 'done'), ('manual_review', 'proposed')))
  THEN
    RAISE EXCEPTION USING ERRCODE = 'check_violation',
      CONSTRAINT = 'external_operations_transition', MESSAGE = 'transition not allowed';
  END IF;

  IF OLD.status = 'confirmed' AND NEW.status = 'canceled' AND OLD.called_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'check_violation',
      CONSTRAINT = 'external_operations_transition', MESSAGE = 'a call may already have started';
  END IF;

  IF NEW.status IN ('done', 'canceled', 'refused') THEN
    NEW.content := NULL;
  ELSIF NEW.content IS DISTINCT FROM OLD.content AND NEW.status <> 'proposed'
    AND NOT (NEW.status = OLD.status AND OLD.provider = 'clickup'
      AND OLD.kind IN ('comentario.criar', 'tarefa.criar')
      AND NEW.content = public.omitir_nomes_da_operacao(OLD.content))
    AND NOT (NEW.status = OLD.status AND OLD.provider = 'clickup' AND OLD.kind = 'tarefa.alterar'
      AND NEW.content = public.limpar_alteracao_clickup(OLD.content))
    AND NOT (NEW.status = OLD.status AND OLD.kind IN ('agenda.criar', 'agenda.editar', 'agenda.excluir')
      AND NEW.content = public.limpar_operacao_da_conexao(OLD.content)) THEN
    -- Fora da proposta, só a retirada exata dos nomes é permitida na desconexão.
    RAISE EXCEPTION USING ERRCODE = 'check_violation',
      CONSTRAINT = 'external_operations_transition', MESSAGE = 'content is bound';
  END IF;

  IF NEW.status = 'proposed' THEN
    NEW.confirmed_at := NULL;
    NEW.channel := NULL;
    NEW.called_at := NULL;
    NEW.effect_until := NULL;
    NEW.claim_until := NULL;
    NEW.uncertain_at := NULL;
    NEW.next_check_at := NULL;
    NEW.checks := 0;
  END IF;

  IF NEW.status = 'proposed' AND (OLD.status <> 'proposed'
      OR NEW.content IS DISTINCT FROM OLD.content OR NEW.proposed_at <> OLD.proposed_at) THEN
    NEW.revision := OLD.revision + 1;
  ELSIF NEW.content IS DISTINCT FROM OLD.content AND NEW.status NOT IN ('done', 'canceled', 'refused') THEN
    -- Invalida qualquer retorno que ainda esteja em voo com os nomes antigos.
    NEW.revision := OLD.revision + 1;
  ELSE
    NEW.revision := OLD.revision;
  END IF;
  RETURN NEW;
END
$$;
