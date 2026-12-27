ALTER TABLE ai_usage ADD COLUMN dispatched_at timestamptz;

-- Sem marcador histórico, as reservas anteriores podem ter chegado ao provedor.
UPDATE ai_usage SET dispatched_at = requested_at;

CREATE INDEX ai_usage_reservas_pendentes ON ai_usage (owner_id, requested_at)
  WHERE dispatched_at IS NULL;
