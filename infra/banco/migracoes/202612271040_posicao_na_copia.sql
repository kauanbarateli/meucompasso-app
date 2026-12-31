-- A mesma leitura filtrada por titular leva a posição usada pelo Quadro.
CREATE OR REPLACE VIEW sync_task_records WITH (security_invoker = true) AS
  SELECT t.owner_id, t.id, t.version,
         jsonb_build_object(
           'title', t.title, 'description', t.description, 'status', t.status,
           'due_on', t.due_on::text, 'due_time', to_char(t.due_time, 'HH24:MI'),
           'completed_at', to_char(t.completed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
           'position', p.position
         ) AS fields
  FROM tasks t
  LEFT JOIN task_positions p ON p.owner_id = t.owner_id AND p.task_id = t.id
  WHERE t.deleted_at IS NULL;
