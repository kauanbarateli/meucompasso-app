-- Os dias escolhidos de um hábito (MS-32, ADR 0146). Um bit por dia, segunda = 1 até domingo = 64,
-- na própria linha da meta: vale desde a mesma segunda e não reescreve semana passada. Zero é
-- "vezes por semana", que é o que toda linha antiga continua sendo. A versão anterior do serviço
-- grava a meta sem citar a coluna e nasce com zero; por isso nenhuma regra a amarra ao número: se
-- ela mudar só o número, os dias deixam de valer pela regra do domínio.
ALTER TABLE habit_goals ADD COLUMN week_days smallint NOT NULL DEFAULT 0
  CHECK (week_days BETWEEN 0 AND 127);

-- A cópia do Mac leva os dias num campo próprio: o aplicativo que não o conhece segue lendo a meta.
CREATE OR REPLACE VIEW sync_habit_records WITH (security_invoker = true) AS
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
                'weekdays_' || to_char(g.effective_from, 'YYYY_MM_DD'), g.week_days)
              FROM habit_goals g
              WHERE g.owner_id = h.owner_id AND g.habit_id = h.id AND g.week_days > 0
            ), '{}'::jsonb)
         || coalesce((
              SELECT jsonb_object_agg(
                p.reason || '_' || to_char(p.starts_on, 'YYYY_MM_DD'), p.resumes_on::text)
              FROM habit_pauses p WHERE p.owner_id = h.owner_id AND p.habit_id = h.id
            ), '{}'::jsonb)
         || coalesce((
              SELECT jsonb_object_agg('study_' || to_char(c.day, 'YYYY_MM_DD'), true)
              FROM habit_contributions c WHERE c.owner_id = h.owner_id AND c.habit_id = h.id
            ), '{}'::jsonb) AS fields
  FROM habits h;
