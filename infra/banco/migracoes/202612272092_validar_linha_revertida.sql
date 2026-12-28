-- As linhas anteriores têm descrição e não têm motivo: passam nas duas regras.
ALTER TABLE statement_import_rows VALIDATE CONSTRAINT statement_import_rows_description;
ALTER TABLE statement_import_rows VALIDATE CONSTRAINT statement_import_rows_kept_reason;
