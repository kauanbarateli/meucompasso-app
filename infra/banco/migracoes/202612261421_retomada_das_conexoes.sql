-- Retomada de conexões e prazo de revogação na exclusão da conta (COR-FN-07).
ALTER TABLE connections
  ADD COLUMN retry_count integer NOT NULL DEFAULT 0 CHECK (retry_count BETWEEN 0 AND 7),
  ADD COLUMN deletion_started_at timestamptz,
  ADD CONSTRAINT connections_deletion_state CHECK (
    deletion_started_at IS NULL OR status = 'disconnected'
  );

-- Pedidos sem alvo podem continuar para outra identidade do mesmo serviço. Carregam só o resumo
-- das identidades que foram desconectadas desde que o pedido abriu.
ALTER TABLE connection_requests
  ADD COLUMN blocked_identity_hashes bytea[] NOT NULL DEFAULT '{}';

CREATE INDEX connection_requests_por_vencimento ON connection_requests (owner_id, expires_at);
