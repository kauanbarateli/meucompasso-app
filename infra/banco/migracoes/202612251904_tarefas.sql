CREATE TABLE tasks (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  title text NOT NULL CHECK (title ~ '\S' AND char_length(title) <= 200),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 10000),
  due_on date,
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  -- O titular vem primeiro: o mesmo identificador em outra conta é outro registro.
  PRIMARY KEY (owner_id, id)
);
CREATE INDEX tasks_por_prazo ON tasks (owner_id, due_on);

ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE tasks FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON tasks TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));

GRANT SELECT, INSERT, UPDATE, DELETE ON tasks TO app_person;
