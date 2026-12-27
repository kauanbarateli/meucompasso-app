-- Uma ocorrência ainda na janela adia a próxima consulta ao Google.
ALTER TABLE google_events ADD COLUMN next_retention_check date;
ALTER TABLE google_events ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0);
