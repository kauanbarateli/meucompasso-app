-- O vínculo mantém o identificador local mesmo quando termina o último acesso externo.
CREATE TABLE clickup_task_links (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id) ON DELETE CASCADE,
  id uuid NOT NULL,
  workspace_id text NOT NULL,
  external_id text NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY (owner_id, id),
  UNIQUE (owner_id, workspace_id, external_id)
);

-- Cada autorização conserva sua própria cópia: uma revogação não apaga o acesso da outra.
CREATE TABLE clickup_task_access (
  owner_id uuid NOT NULL,
  task_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  PRIMARY KEY (owner_id, task_id, connection_id),
  FOREIGN KEY (owner_id, task_id) REFERENCES clickup_task_links (owner_id, id),
  FOREIGN KEY (owner_id, connection_id) REFERENCES connections (owner_id, id) ON DELETE CASCADE
);

-- Escolhas de espaço e lista, separadas da cópia das tarefas.
CREATE TABLE clickup_catalog (
  owner_id uuid NOT NULL,
  id uuid NOT NULL,
  connection_id uuid NOT NULL,
  workspace_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('workspace', 'space', 'list')),
  external_id text NOT NULL,
  space_id text NOT NULL,
  name text NOT NULL,
  selected boolean NOT NULL DEFAULT false,
  loaded_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id),
  UNIQUE (owner_id, connection_id, workspace_id, kind, external_id),
  FOREIGN KEY (owner_id, connection_id) REFERENCES connections (owner_id, id) ON DELETE CASCADE
);

-- Nenhuma página parcial substitui a cópia confirmada.
CREATE TABLE clickup_loads (
  owner_id uuid NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  connection_id uuid NOT NULL,
  workspace_id text NOT NULL,
  generation integer NOT NULL CHECK (generation > 0),
  assignee_id text NOT NULL,
  next_page integer NOT NULL DEFAULT 0 CHECK (next_page >= 0),
  selected_lists jsonb NOT NULL CHECK (jsonb_typeof(selected_lists) = 'array'),
  closed_since timestamptz NOT NULL,
  started_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, connection_id, workspace_id),
  UNIQUE (owner_id, id),
  FOREIGN KEY (owner_id, connection_id) REFERENCES connections (owner_id, id) ON DELETE CASCADE
);
CREATE TABLE clickup_load_items (
  owner_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  workspace_id text NOT NULL,
  external_id text NOT NULL,
  content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  PRIMARY KEY (owner_id, connection_id, workspace_id, external_id),
  FOREIGN KEY (owner_id, connection_id, workspace_id)
    REFERENCES clickup_loads (owner_id, connection_id, workspace_id) ON DELETE CASCADE
);

ALTER TABLE clickup_task_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE clickup_task_links FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON clickup_task_links TO app_person
  USING (owner_id = (SELECT current_owner_id())) WITH CHECK (owner_id = (SELECT current_owner_id()));
ALTER TABLE clickup_task_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE clickup_task_access FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON clickup_task_access TO app_person
  USING (owner_id = (SELECT current_owner_id())) WITH CHECK (owner_id = (SELECT current_owner_id()));
ALTER TABLE clickup_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE clickup_catalog FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON clickup_catalog TO app_person
  USING (owner_id = (SELECT current_owner_id())) WITH CHECK (owner_id = (SELECT current_owner_id()));
ALTER TABLE clickup_loads ENABLE ROW LEVEL SECURITY;
ALTER TABLE clickup_loads FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON clickup_loads TO app_person
  USING (owner_id = (SELECT current_owner_id())) WITH CHECK (owner_id = (SELECT current_owner_id()));
ALTER TABLE clickup_load_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE clickup_load_items FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON clickup_load_items TO app_person
  USING (owner_id = (SELECT current_owner_id())) WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON clickup_task_links, clickup_task_access, clickup_catalog, clickup_loads, clickup_load_items TO app_person;

-- O pedido de descoberta existe até a publicação completa do catálogo.
CREATE TABLE clickup_discoveries (
  owner_id uuid NOT NULL,
  id uuid NOT NULL,
  connection_id uuid NOT NULL,
  generation integer NOT NULL,
  started_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  PRIMARY KEY (owner_id, id),
  FOREIGN KEY (owner_id, connection_id) REFERENCES connections (owner_id, id) ON DELETE CASCADE
);
ALTER TABLE clickup_discoveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE clickup_discoveries FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON clickup_discoveries TO app_person
  USING (owner_id = (SELECT current_owner_id())) WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON clickup_discoveries TO app_person;

-- A escolha local não altera a situação da tarefa na origem.
CREATE TABLE clickup_status_groups (
  owner_id uuid NOT NULL,
  id uuid NOT NULL,
  connection_id uuid NOT NULL,
  workspace_id text NOT NULL,
  original_status text NOT NULL,
  local_group text NOT NULL CHECK (local_group IN ('open', 'in_progress', 'done')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id),
  UNIQUE (owner_id, connection_id, workspace_id, original_status),
  FOREIGN KEY (owner_id, connection_id) REFERENCES connections (owner_id, id) ON DELETE CASCADE
);
ALTER TABLE clickup_status_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE clickup_status_groups FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON clickup_status_groups TO app_person
  USING (owner_id = (SELECT current_owner_id())) WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON clickup_status_groups TO app_person;
