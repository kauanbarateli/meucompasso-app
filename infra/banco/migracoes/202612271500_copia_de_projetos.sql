-- A cópia do Mac passa a levar projetos, o projeto de cada tarefa e os vínculos com outros
-- registros (ADR 0081, 0060 e 0099). As visões não duplicam dados e obedecem às permissões e ao
-- RLS de quem as consulta. O vínculo leva tipo e identificador, nunca título ou conteúdo.
CREATE VIEW sync_project_records WITH (security_invoker = true) AS
  SELECT owner_id, id, version,
         jsonb_build_object(
           'name', name, 'archived', archived,
           'cover_id', cover_id, 'pending_cover_id', pending_cover_id,
           'created_at', to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
         ) AS fields
  FROM projects
  WHERE deleted_at IS NULL;
GRANT SELECT ON sync_project_records TO app_person;

-- O identificador é o da tarefa. A linha continua quando o projeto é excluído: sem o projeto na
-- cópia ela não conta, e desfazer a exclusão a traz de volta.
CREATE VIEW sync_project_task_records WITH (security_invoker = true) AS
  SELECT owner_id, task_id AS id, version,
         jsonb_build_object('project', project_id) AS fields
  FROM project_tasks;
GRANT SELECT ON sync_project_task_records TO app_person;

CREATE VIEW sync_project_link_records WITH (security_invoker = true) AS
  SELECT owner_id, id, version,
         jsonb_build_object(
           'project', project_id, 'kind', kind, 'target', target_id,
           'created_at', to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
         ) AS fields
  FROM project_links
  WHERE removed_at IS NULL;
GRANT SELECT ON sync_project_link_records TO app_person;
