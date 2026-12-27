-- Anotações pertencem à pessoa, mesmo após desconectar a origem.
CREATE TABLE clickup_private_notes (
  owner_id uuid NOT NULL,
  task_id uuid NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  text text NOT NULL CHECK (char_length(text) <= 50000),
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, task_id),
  FOREIGN KEY (owner_id, task_id) REFERENCES clickup_task_links (owner_id, id)
);
ALTER TABLE clickup_private_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE clickup_private_notes FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON clickup_private_notes TO app_person
  USING (owner_id = (SELECT current_owner_id())) WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON clickup_private_notes TO app_person;
