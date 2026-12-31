-- O padrão 1 garante que as linhas anteriores satisfaçam as duas regras novas.
ALTER TABLE statement_import_maps VALIDATE CONSTRAINT statement_import_maps_version_positive;
ALTER TABLE statement_import_rows VALIDATE CONSTRAINT statement_import_rows_version_positive;
