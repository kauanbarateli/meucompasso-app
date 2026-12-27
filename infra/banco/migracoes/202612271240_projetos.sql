-- Projetos e o projeto de cada tarefa (MC08-01, ADR 0060).
CREATE TABLE projects (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  name text NOT NULL CHECK (name ~ '\S' AND char_length(name) <= 200),
  archived boolean NOT NULL DEFAULT false,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id)
);

-- A chave é a garantia de um projeto por tarefa. A linha fica quando a tarefa é desligada, para a
-- versão não voltar atrás. Sem cascata: antes de uma tarefa sair de vez, a limpeza de Projetos
-- apaga a linha dela e anota a saída no diário.
CREATE TABLE project_tasks (
  owner_id uuid NOT NULL,
  task_id uuid NOT NULL,
  project_id uuid,
  version integer NOT NULL CHECK (version >= 1),
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, task_id),
  FOREIGN KEY (owner_id, task_id) REFERENCES tasks (owner_id, id),
  FOREIGN KEY (owner_id, project_id) REFERENCES projects (owner_id, id)
);
CREATE INDEX project_tasks_por_projeto ON project_tasks (owner_id, project_id);

ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE projects FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON projects TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON projects TO app_person;

ALTER TABLE project_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_tasks FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON project_tasks TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON project_tasks TO app_person;
