-- A cópia do Mac passa a levar hábitos (MC14-03). As visões não duplicam dados e obedecem às
-- permissões e ao RLS de quem as consulta. Valor de campo é sempre simples: o motor do cliente
-- não guarda lista, então cada dia, meta e período é um campo com o dia no nome.
CREATE VIEW sync_habit_records WITH (security_invoker = true) AS
  SELECT h.owner_id, h.id, h.version,
         jsonb_build_object('name', h.name, 'icon', h.icon, 'started_on', h.started_on::text)
         || coalesce((
              SELECT jsonb_object_agg('day_' || to_char(m.marked_on, 'YYYY_MM_DD'), true)
              FROM habit_marks m WHERE m.owner_id = h.owner_id AND m.habit_id = h.id
            ), '{}'::jsonb)
         || coalesce((
              SELECT jsonb_object_agg(
                'goal_' || to_char(g.effective_from, 'YYYY_MM_DD'), g.weekly_target)
              FROM habit_goals g WHERE g.owner_id = h.owner_id AND g.habit_id = h.id
            ), '{}'::jsonb)
         || coalesce((
              SELECT jsonb_object_agg(
                p.reason || '_' || to_char(p.starts_on, 'YYYY_MM_DD'), p.resumes_on::text)
              FROM habit_pauses p WHERE p.owner_id = h.owner_id AND p.habit_id = h.id
            ), '{}'::jsonb) AS fields
  FROM habits h;
GRANT SELECT ON sync_habit_records TO app_person;

-- Uma fonte só para a carga paginada e para o diário, com o tipo de cada registro.
CREATE VIEW sync_records WITH (security_invoker = true) AS
  SELECT owner_id, 'tarefa'::text AS entity_type, id, version, fields FROM sync_task_records
  UNION ALL
  SELECT owner_id, 'habito'::text AS entity_type, id, version, fields FROM sync_habit_records;
GRANT SELECT ON sync_records TO app_person;
