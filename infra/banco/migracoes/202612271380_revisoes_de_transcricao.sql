-- Autorizações e recibos de cada revisão permanecem para reconhecer entregas atrasadas.
ALTER TABLE meeting_publications DROP CONSTRAINT meeting_publications_owner_id_session_id_key;
ALTER TABLE meeting_publications DROP CONSTRAINT meeting_publications_owner_id_document_id_key;
-- A instalação que pediu a autorização. Vazio nas publicações anteriores, que não travam o emissor.
ALTER TABLE meeting_publications ADD COLUMN device_id text;
ALTER TABLE meeting_publications ADD COLUMN take_over boolean NOT NULL DEFAULT false;
-- Só o que foi recebido ocupa a revisão: uma autorização abandonada não pode travar a reunião.
CREATE UNIQUE INDEX meeting_publications_received_revision
  ON meeting_publications (owner_id, session_id, version) WHERE document_id IS NOT NULL;
ALTER TABLE meeting_delivery_keys DROP CONSTRAINT meeting_delivery_keys_version_check;
ALTER TABLE meeting_delivery_keys ADD CONSTRAINT meeting_delivery_keys_version_check CHECK (version >= 1);
ALTER TABLE drive_transcripts DROP CONSTRAINT drive_transcripts_version_check;
ALTER TABLE drive_transcripts ADD CONSTRAINT drive_transcripts_version_check CHECK (version >= 1);
GRANT UPDATE ON drive_transcripts TO app_person;
