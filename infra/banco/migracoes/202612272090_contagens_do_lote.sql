-- As contagens do que não virou linha do lote ficam nele: o recibo do comando não as diz.
ALTER TABLE statement_import_batches
  ADD COLUMN known_rows integer NOT NULL DEFAULT 0,
  ADD COLUMN error_rows integer NOT NULL DEFAULT 0,
  ADD COLUMN ignored_rows integer NOT NULL DEFAULT 0;
