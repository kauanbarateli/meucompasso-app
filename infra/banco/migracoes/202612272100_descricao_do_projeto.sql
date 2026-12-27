-- Descrição opcional; a versão anterior continua criando projetos sem informar o campo.
ALTER TABLE projects ADD COLUMN description text NOT NULL DEFAULT ''
  CHECK (char_length(description) <= 280);

CREATE OR REPLACE VIEW sync_project_records WITH (security_invoker = true) AS
  SELECT owner_id, id, version,
         jsonb_build_object(
           'name', name, 'description', description, 'archived', archived,
           'cover_id', cover_id, 'pending_cover_id', pending_cover_id,
           'created_at', to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
         ) AS fields
  FROM projects WHERE deleted_at IS NULL;
