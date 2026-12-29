-- A fila serializa as operações de uma conexão.
ALTER TABLE connection_private.connection_secrets
  DROP COLUMN claim_id,
  DROP COLUMN claim_until;
