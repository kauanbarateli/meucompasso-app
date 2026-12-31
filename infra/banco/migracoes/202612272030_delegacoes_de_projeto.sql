-- Vínculos de tarefas externas e registro mínimo de delegação (ADR 0122).
-- O identificador da origem não depende da cópia local, que pode desaparecer ao perder acesso.
CREATE TABLE project_clickup_tasks (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  task_id uuid NOT NULL,
  project_id uuid,
  version integer NOT NULL CHECK (version >= 1),
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, task_id),
  FOREIGN KEY (owner_id, project_id) REFERENCES projects (owner_id, id) ON DELETE CASCADE
);
CREATE INDEX project_clickup_tasks_por_projeto ON project_clickup_tasks (owner_id, project_id);

-- Enquanto a confirmação está pendente, só a proposta conhece o resultado pretendido.
-- Ao confirmar uma saída completa, fica apenas o registro necessário ao histórico.
CREATE TABLE project_delegations (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  task_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  project_id uuid,
  recipients jsonb NOT NULL CHECK (jsonb_typeof(recipients) = 'array'),
  removed_self boolean NOT NULL,
  created_at timestamptz NOT NULL,
  confirmed_at timestamptz,
  version integer NOT NULL CHECK (version >= 1),
  PRIMARY KEY (owner_id, id),
  FOREIGN KEY (owner_id, project_id) REFERENCES projects (owner_id, id)
);
CREATE INDEX project_delegations_por_projeto ON project_delegations (owner_id, project_id, confirmed_at);

ALTER TABLE project_clickup_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_clickup_tasks FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON project_clickup_tasks TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON project_clickup_tasks TO app_person;

ALTER TABLE project_delegations ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_delegations FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON project_delegations TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON project_delegations TO app_person;

-- A exclusão efetiva usa um papel separado, sempre preso ao mesmo titular.
GRANT SELECT, DELETE ON project_clickup_tasks, project_delegations TO app_eraser;
CREATE POLICY eliminacao ON project_clickup_tasks TO app_eraser
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
CREATE POLICY eliminacao ON project_delegations TO app_eraser
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
