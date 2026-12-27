-- A chamada que revoga no serviço de fora não segura transação (LG-02, ADR 0043). No lugar
-- da trava fica a intenção anotada: o trabalho em curso, ou o pedido marcado aqui.
ALTER TABLE connection_requests ADD COLUMN revoking_until timestamptz;

-- A revogação do Google vale para a identidade no projeto inteiro: enquanto uma está no ar,
-- ninguém começa autorização nova. Atravessa contas e responde só sim ou não.
CREATE FUNCTION google_revogacao_em_curso(agora timestamptz)
  RETURNS boolean
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT public.current_owner_id() IS NULL
      OR EXISTS (
        SELECT 1 FROM public.jobs j
        JOIN public.connection_revocations r ON r.owner_id = j.owner_id AND r.id = j.connection_id
        WHERE j.kind = 'conexoes' AND j.entity_type = 'revogarConcessaoDeConexao'
          AND j.status = 'running' AND j.lease_until > agora AND r.service = 'google'
      )
      OR EXISTS (
        SELECT 1 FROM public.connection_requests q
        WHERE q.service = 'google' AND q.revoking_until > agora
      )
  $$;
REVOKE EXECUTE ON FUNCTION google_revogacao_em_curso(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION google_revogacao_em_curso(timestamptz) TO app_person;
