-- Só o titular pode alterar o evento; ausência de informação mantém leitura, sem conceder escrita.
ALTER TABLE google_calendars ADD COLUMN is_owner boolean NOT NULL DEFAULT false;
ALTER TABLE google_events ADD COLUMN source_etag text;
ALTER TABLE google_events ADD COLUMN organizer_self boolean NOT NULL DEFAULT false;
ALTER TABLE google_events ADD COLUMN guests_can_modify boolean NOT NULL DEFAULT false;

-- A finalidade é única e conserva também fotos, Drive e Gmail e envio, das migrações 1520 e 1970.
ALTER TABLE connection_requests DROP CONSTRAINT connection_requests_finalidade_check;
ALTER TABLE connection_requests ADD CONSTRAINT connection_requests_finalidade_check
  CHECK (finalidade IN ('fotos', 'drive', 'drive_amplo', 'gmail', 'gmail_envio', 'agenda_editar'));
