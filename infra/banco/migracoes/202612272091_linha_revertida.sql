-- A linha revertida perde o texto do banco. O vínculo que deu conta bancária a um lançamento fica
-- marcado, para a reversão a tirar, e a linha que fica diz por quê.
ALTER TABLE statement_import_rows
  ALTER COLUMN description DROP NOT NULL,
  ADD COLUMN assigned_account boolean NOT NULL DEFAULT false,
  ADD COLUMN kept_reason text;
ALTER TABLE statement_import_rows
  ADD CONSTRAINT statement_import_rows_description
    CHECK (description IS NOT NULL OR reverted_at IS NOT NULL) NOT VALID,
  ADD CONSTRAINT statement_import_rows_kept_reason
    CHECK (kept_reason IN ('alterado', 'fatura', 'outro_extrato')) NOT VALID;
