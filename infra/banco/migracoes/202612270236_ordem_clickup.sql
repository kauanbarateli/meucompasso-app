-- A posição é da pessoa, e continua mesmo se a autorização for retirada.
CREATE TABLE clickup_task_positions (
  owner_id uuid NOT NULL,
  task_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  position text COLLATE "C" NOT NULL
    CHECK (length(position) = 32 AND position ~ '^[0-9a-f]{32}$'),
  PRIMARY KEY (owner_id, task_id),
  FOREIGN KEY (owner_id, task_id) REFERENCES clickup_task_links (owner_id, id)
);
ALTER TABLE clickup_task_positions ENABLE ROW LEVEL SECURITY;
ALTER TABLE clickup_task_positions FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON clickup_task_positions TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON clickup_task_positions TO app_person;
