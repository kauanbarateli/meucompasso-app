-- Campos necessários ao detalhe e à junção de convites de contas distintas.
ALTER TABLE google_events ADD COLUMN ical_uid text;
ALTER TABLE google_events ADD COLUMN attendees jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE google_events ADD COLUMN attendees_incomplete boolean NOT NULL DEFAULT false;
ALTER TABLE google_events ADD COLUMN self_response text;
ALTER TABLE google_events ADD COLUMN location text;
ALTER TABLE google_events ADD COLUMN meeting_url text;

-- A próxima leitura deve pedir de novo também eventos que não mudaram na origem.
-- A cópia publicada continua disponível até a nova carga terminar.
DELETE FROM google_event_loads;
UPDATE google_calendars SET sync_cursor = NULL, synced_at = NULL, sync_failures = 0;
