-- A confirmação continua desligada: estas colunas só reservam a identidade para uso futuro.
ALTER TABLE statement_import_maps
  ADD COLUMN ofx_bank_id text,
  ADD COLUMN ofx_branch_id text,
  ADD COLUMN ofx_account_id text,
  ADD CONSTRAINT statement_import_maps_ofx_identity CHECK (
    (ofx_bank_id IS NULL AND ofx_branch_id IS NULL AND ofx_account_id IS NULL)
    OR (ofx_bank_id IS NOT NULL AND ofx_account_id IS NOT NULL
        AND char_length(ofx_bank_id) BETWEEN 1 AND 255
        AND char_length(ofx_account_id) BETWEEN 1 AND 255
        AND (ofx_branch_id IS NULL OR char_length(ofx_branch_id) BETWEEN 1 AND 255))
  );
ALTER TABLE statement_import_rows
  ADD COLUMN ofx_bank_id text,
  ADD COLUMN ofx_branch_id text,
  ADD COLUMN ofx_account_id text,
  ADD COLUMN ofx_fitid text,
  ADD CONSTRAINT statement_import_rows_ofx_identity CHECK (
    (ofx_bank_id IS NULL AND ofx_branch_id IS NULL AND ofx_account_id IS NULL AND ofx_fitid IS NULL)
    OR (ofx_bank_id IS NOT NULL AND ofx_account_id IS NOT NULL AND ofx_fitid IS NOT NULL
        AND char_length(ofx_bank_id) BETWEEN 1 AND 255
        AND char_length(ofx_account_id) BETWEEN 1 AND 255
        AND char_length(ofx_fitid) BETWEEN 1 AND 255
        AND (ofx_branch_id IS NULL OR char_length(ofx_branch_id) BETWEEN 1 AND 255))
  );
-- Não é único: alguns bancos reutilizam FITID; nesses casos a conferência recua.
CREATE INDEX statement_import_rows_ofx_lookup ON statement_import_rows
  (owner_id, account_id, ofx_bank_id, ofx_account_id, ofx_fitid)
  WHERE reverted_at IS NULL AND ofx_fitid IS NOT NULL;
