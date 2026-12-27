-- Mapa e linha mudam separadamente: cada um leva a versão desde a primeira gravação.
ALTER TABLE statement_import_maps
  ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE statement_import_maps
  ADD CONSTRAINT statement_import_maps_version_positive CHECK (version >= 1) NOT VALID;

ALTER TABLE statement_import_rows
  ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE statement_import_rows
  ADD CONSTRAINT statement_import_rows_version_positive CHECK (version >= 1) NOT VALID;
