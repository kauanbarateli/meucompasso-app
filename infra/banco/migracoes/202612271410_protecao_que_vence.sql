-- A proteção das revogações vale enquanto vale o que a justifica (LG-02, ADR 0043).

-- Um pedido vencido e abandonado não protege concessão nenhuma. A resposta diz o que protege:
-- uma conexão, que dura, ou um pedido em aberto, que passa. Sem dado de outra conta.
DROP FUNCTION google_concessao_protegida(text, uuid);
CREATE FUNCTION google_concessao_protegida(
  identidade text, pedido_excluido uuid, agora timestamptz, consumido_desde timestamptz
)
  RETURNS text
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT CASE
      WHEN public.current_owner_id() IS NULL OR EXISTS (
        SELECT 1 FROM public.connections c
        WHERE c.service = 'google' AND c.status <> 'disconnected'
          AND (identidade IS NULL OR c.external_id = identidade)
      ) THEN 'conexao'
      WHEN EXISTS (
        SELECT 1 FROM public.connection_requests r
        WHERE r.service = 'google'
          AND (pedido_excluido IS NULL OR r.owner_id <> public.current_owner_id() OR r.id <> pedido_excluido)
          -- Aberto, ou com o retorno chegado há pouco e a troca ainda em curso.
          AND (r.expires_at > agora OR r.consumed_at > consumido_desde)
      ) THEN 'pedido'
    END
  $$;
REVOKE EXECUTE ON FUNCTION google_concessao_protegida(text, uuid, timestamptz, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION google_concessao_protegida(text, uuid, timestamptz, timestamptz) TO app_person;

-- O trabalho só barra uma autorização nova logo depois de tomado (a posse vence depois de
-- `posse_minima`) e só sem conexão ativa da identidade: com ela, ele não chama o provedor.
DROP FUNCTION google_revogacao_em_curso(timestamptz);
CREATE FUNCTION google_revogacao_em_curso(agora timestamptz, posse_minima timestamptz)
  RETURNS boolean
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT public.current_owner_id() IS NULL
      OR EXISTS (
        SELECT 1 FROM public.jobs j
        JOIN public.connection_revocations r ON r.owner_id = j.owner_id AND r.id = j.connection_id
        WHERE j.kind = 'conexoes' AND j.entity_type = 'revogarConcessaoDeConexao'
          AND j.status = 'running' AND j.lease_until > posse_minima AND r.service = 'google'
          AND NOT EXISTS (
            SELECT 1 FROM public.connections c
            WHERE c.service = 'google' AND c.status <> 'disconnected'
              AND c.external_id = r.external_id
          )
      )
      OR EXISTS (
        SELECT 1 FROM public.connection_requests q
        WHERE q.service = 'google' AND q.revoking_until > agora
      )
  $$;
REVOKE EXECUTE ON FUNCTION google_revogacao_em_curso(timestamptz, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION google_revogacao_em_curso(timestamptz, timestamptz) TO app_person;

-- O limite de começos de autorização por sessão. O pedido sai quando termina; a contagem fica.
CREATE TABLE connection_request_starts (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1,
  session_hash bytea NOT NULL CHECK (octet_length(session_hash) = 32),
  created_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, id)
);
CREATE INDEX connection_request_starts_por_sessao
  ON connection_request_starts (owner_id, session_hash, created_at);
ALTER TABLE connection_request_starts ENABLE ROW LEVEL SECURITY;
ALTER TABLE connection_request_starts FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON connection_request_starts TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, DELETE ON connection_request_starts TO app_person;
