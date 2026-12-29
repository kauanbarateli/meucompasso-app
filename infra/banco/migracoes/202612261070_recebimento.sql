-- A época distingue dois históricos com as mesmas versões. O serviço lê, só o migrador gira.
CREATE SCHEMA sync_meta;
REVOKE ALL ON SCHEMA sync_meta FROM PUBLIC;
GRANT USAGE ON SCHEMA sync_meta TO app_person;
CREATE TABLE sync_meta.journal_epoch (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  epoch uuid NOT NULL DEFAULT gen_random_uuid()
);
INSERT INTO sync_meta.journal_epoch DEFAULT VALUES;
GRANT SELECT ON sync_meta.journal_epoch TO app_person;

-- A visão não duplica dados e obedece às permissões e ao RLS de quem a consulta.
CREATE VIEW sync_task_records WITH (security_invoker = true) AS
  SELECT owner_id, id, version,
         jsonb_build_object(
           'title', title, 'description', description, 'status', status,
           'due_on', due_on::text, 'due_time', to_char(due_time, 'HH24:MI'),
           'completed_at', to_char(completed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
         ) AS fields
  FROM tasks
  WHERE deleted_at IS NULL;
GRANT SELECT ON sync_task_records TO app_person;
