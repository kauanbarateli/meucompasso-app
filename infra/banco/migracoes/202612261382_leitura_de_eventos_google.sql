-- Marca técnica da última leitura de eventos por uma tela, sem conteúdo da pessoa.
ALTER TABLE connections ADD COLUMN events_read_at timestamptz;
