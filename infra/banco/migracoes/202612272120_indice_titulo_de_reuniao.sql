-- O índice é derivado: as transcrições existentes recebem o mesmo trabalho de uma revisão.
INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
SELECT t.owner_id, gen_random_uuid(), 'reunioes', 'transcricao', t.id, now()
FROM drive_transcripts t
WHERE NOT EXISTS (
  SELECT 1 FROM jobs j
  WHERE j.owner_id = t.owner_id AND j.kind = 'reunioes'
    AND j.entity_type = 'transcricao' AND j.entity_id = t.id
    AND j.status IN ('pending', 'running')
);
