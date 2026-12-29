-- COR-MC25-02 (ADR 0127): a proposta externa guarda o desfecho da operação, e a do agente guarda
-- a geração do aparelho que a propôs, para o que um corte cancelou não voltar numa nova ligação.
ALTER TABLE public.assistant_proposals ADD COLUMN agent_generation integer;
-- A lista de estados só alarga. O VALIDATE vem no arquivo seguinte.
ALTER TABLE public.assistant_proposals DROP CONSTRAINT assistant_proposals_state_check;
ALTER TABLE public.assistant_proposals
  ADD CONSTRAINT assistant_proposals_state_check CHECK (state IN (
    'pendente', 'enviando', 'confirmada', 'nao_feita', 'a_conferir',
    'recusada', 'cancelada', 'desfeita'
  )) NOT VALID;

CREATE FUNCTION public.current_device_generation(cliente text, aparelho text) RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT d.generation FROM identity.device d
     WHERE d.owner_id = public.current_owner_id() AND d.client_id = cliente AND d.id = aparelho
  $$;
REVOKE EXECUTE ON FUNCTION public.current_device_generation(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_device_generation(text, text) TO app_person;
