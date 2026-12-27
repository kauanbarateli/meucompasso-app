-- Cursos e suas matérias ficam juntos para preservar a ordem e a versão vista (MC15-01).
CREATE TABLE study_courses (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  state text NOT NULL CHECK (octet_length(state) <= 200000),
  deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id)
);
ALTER TABLE study_courses ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_courses FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON study_courses TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON study_courses TO app_person;
CREATE VIEW sync_study_courses WITH (security_invoker = true) AS
  SELECT owner_id, id, version, jsonb_build_object('state', state, 'deleted', deleted) AS fields
  FROM study_courses;
GRANT SELECT ON sync_study_courses TO app_person;

-- A última escolha é da conta, mesmo quando outro aparelho abre Estudos.
CREATE TABLE study_preferences (
  owner_id uuid PRIMARY KEY REFERENCES accounts (owner_id),
  selected uuid,
  version integer NOT NULL CHECK (version > 1),
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  FOREIGN KEY (owner_id, selected) REFERENCES study_courses (owner_id, id)
);
ALTER TABLE study_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_preferences FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON study_preferences TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON study_preferences TO app_person;
CREATE VIEW sync_study_preferences WITH (security_invoker = true) AS
  SELECT owner_id, '01990000-0000-7000-8000-000000000004'::uuid AS id, version,
         jsonb_build_object('selected', selected) AS fields FROM study_preferences;
GRANT SELECT ON sync_study_preferences TO app_person;

-- Exclusão da conta, sempre limitada ao titular (ADR 0070).
GRANT SELECT, DELETE ON study_courses, study_preferences TO app_eraser;
CREATE POLICY eliminacao ON study_courses TO app_eraser
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
CREATE POLICY eliminacao ON study_preferences TO app_eraser
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
