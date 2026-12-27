-- Estudo que conta no hábito (MC15-04, ADR 0133). A contribuição fica à parte da marca feita à
-- mão, e o dia do hábito é a união das duas: tirar uma não leva a outra.
CREATE TABLE habit_contributions (
  owner_id uuid NOT NULL,
  -- Quem contribuiu, no módulo de origem: a mesma referência nunca vira duas contribuições.
  reference uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  habit_id uuid NOT NULL,
  day date NOT NULL,
  source text NOT NULL CHECK (source IN ('study')),
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, reference),
  FOREIGN KEY (owner_id, habit_id) REFERENCES habits (owner_id, id)
);
CREATE INDEX habit_contributions_habit ON habit_contributions (owner_id, habit_id, day);

-- O consentimento: em que hábito o estudo de um curso conta. Sem hábito, está desligado.
CREATE TABLE study_habit_links (
  owner_id uuid NOT NULL,
  course_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  habit_id uuid,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, course_id),
  FOREIGN KEY (owner_id, course_id) REFERENCES study_courses (owner_id, id)
);

ALTER TABLE habit_contributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE habit_contributions FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON habit_contributions TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON habit_contributions TO app_person;

ALTER TABLE study_habit_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_habit_links FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON study_habit_links TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON study_habit_links TO app_person;

CREATE VIEW sync_study_habit_links WITH (security_invoker = true) AS
  SELECT owner_id, course_id AS id, version, jsonb_build_object('habit_id', habit_id) AS fields
  FROM study_habit_links;
GRANT SELECT ON sync_study_habit_links TO app_person;

-- Exclusão da conta, sempre limitada ao titular (ADR 0070).
GRANT SELECT, DELETE ON habit_contributions, study_habit_links TO app_eraser;
CREATE POLICY eliminacao ON habit_contributions TO app_eraser
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
CREATE POLICY eliminacao ON study_habit_links TO app_eraser
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));

-- A cópia do Mac leva o dia que o estudo marcou num campo próprio: a marca manual segue igual.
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
                p.reason || '_' || to_char(p.starts_on, 'YYYY_MM_DD'), p.resumes_on::text)
              FROM habit_pauses p WHERE p.owner_id = h.owner_id AND p.habit_id = h.id
            ), '{}'::jsonb)
         || coalesce((
              SELECT jsonb_object_agg('study_' || to_char(c.day, 'YYYY_MM_DD'), true)
              FROM habit_contributions c WHERE c.owner_id = h.owner_id AND c.habit_id = h.id
            ), '{}'::jsonb) AS fields
  FROM habits h;
