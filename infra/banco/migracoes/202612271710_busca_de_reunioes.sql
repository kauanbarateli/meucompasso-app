-- Índice derivado de falas: a retirada física da transcrição apaga-o na mesma transação.
CREATE TABLE meeting_search_entries (
  owner_id uuid NOT NULL,
  transcript_id uuid NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  source_revision integer NOT NULL CHECK (source_revision > 0),
  words text NOT NULL,
  PRIMARY KEY (owner_id, transcript_id, id),
  FOREIGN KEY (owner_id, transcript_id) REFERENCES public.drive_transcripts(owner_id, id) ON DELETE CASCADE
);
CREATE INDEX meeting_search_entries_id_idx ON meeting_search_entries(owner_id, id);
ALTER TABLE meeting_search_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_search_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON meeting_search_entries TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON meeting_search_entries TO app_person;
CREATE POLICY eliminacao ON meeting_search_entries TO app_eraser
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, DELETE ON meeting_search_entries TO app_eraser;

UPDATE jobs SET run_at = NULL, version = version + 1
WHERE kind = 'reunioes' AND entity_type = 'transcricao' AND status = 'pending';

-- As transcrições existentes recebem o mesmo trabalho do recebimento, uma só vez.
INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
SELECT t.owner_id, gen_random_uuid(), 'reunioes', 'transcricao', t.id, now()
FROM drive_transcripts t
WHERE NOT EXISTS (SELECT 1 FROM jobs j WHERE j.owner_id=t.owner_id AND j.kind='reunioes'
  AND j.entity_type='transcricao' AND j.entity_id=t.id AND j.status IN ('pending', 'running'));

-- A reconstrução genérica também inclui os arquivos que já estavam no Drive.
INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
SELECT owner_id, gen_random_uuid(), 'busca', 'indice', owner_id, now()
FROM (SELECT owner_id FROM drive_entries WHERE object_id IS NOT NULL AND trash_id IS NULL
      UNION SELECT owner_id FROM study_courses WHERE NOT deleted) AS titulares;
