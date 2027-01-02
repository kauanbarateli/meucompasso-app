-- Só a rota opaca atravessa contas; conteúdo e segredo continuam por titular.
CREATE TABLE clickup_notice_channels (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  connection_id uuid NOT NULL,
  workspace_id text NOT NULL,
  generation integer NOT NULL CHECK (generation > 0),
  health text NOT NULL CHECK (health IN ('active', 'suspended')),
  checked_at timestamptz,
  PRIMARY KEY (owner_id, id),
  UNIQUE (id),
  UNIQUE (owner_id, connection_id, workspace_id),
  FOREIGN KEY (owner_id, connection_id) REFERENCES connections (owner_id, id)
);
CREATE TABLE clickup_notice_events (
  owner_id uuid NOT NULL,
  channel_id uuid NOT NULL,
  event_id text NOT NULL,
  task_id text NOT NULL,
  sequence bigint NOT NULL CHECK (sequence >= 0),
  received_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, channel_id, event_id),
  FOREIGN KEY (owner_id, channel_id) REFERENCES clickup_notice_channels (owner_id, id)
);
CREATE TABLE clickup_notice_watermarks (
  owner_id uuid NOT NULL,
  channel_id uuid NOT NULL,
  task_id text NOT NULL,
  sequence bigint NOT NULL CHECK (sequence >= 0),
  PRIMARY KEY (owner_id, channel_id, task_id),
  FOREIGN KEY (owner_id, channel_id) REFERENCES clickup_notice_channels (owner_id, id)
);
CREATE TABLE clickup_notice_pending (
  owner_id uuid NOT NULL,
  channel_id uuid NOT NULL,
  task_id text NOT NULL,
  sequence bigint NOT NULL CHECK (sequence >= 0),
  PRIMARY KEY (owner_id, channel_id, task_id),
  FOREIGN KEY (owner_id, channel_id) REFERENCES clickup_notice_channels (owner_id, id)
);
ALTER TABLE clickup_notice_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE clickup_notice_channels FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON clickup_notice_channels TO app_person
  USING (owner_id = (SELECT current_owner_id())) WITH CHECK (owner_id = (SELECT current_owner_id()));
ALTER TABLE clickup_notice_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE clickup_notice_events FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON clickup_notice_events TO app_person
  USING (owner_id = (SELECT current_owner_id())) WITH CHECK (owner_id = (SELECT current_owner_id()));
ALTER TABLE clickup_notice_watermarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE clickup_notice_watermarks FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON clickup_notice_watermarks TO app_person
  USING (owner_id = (SELECT current_owner_id())) WITH CHECK (owner_id = (SELECT current_owner_id()));
ALTER TABLE clickup_notice_pending ENABLE ROW LEVEL SECURITY;
ALTER TABLE clickup_notice_pending FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON clickup_notice_pending TO app_person
  USING (owner_id = (SELECT current_owner_id())) WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON clickup_notice_channels, clickup_notice_events,
  clickup_notice_watermarks, clickup_notice_pending TO app_person;

-- A entrada pública descobre somente o titular da rota opaca. Não lê segredo ou conteúdo.
CREATE FUNCTION public.clickup_notice_owner(canal uuid) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT owner_id FROM public.clickup_notice_channels WHERE id = canal
  $$;
REVOKE ALL ON FUNCTION public.clickup_notice_owner(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.clickup_notice_owner(uuid) TO app_service;

-- O segredo usa a mesma porta cifrada de conexões e sai junto com o canal do titular.
CREATE FUNCTION public.remover_segredo_do_canal_clickup() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  DELETE FROM connection_private.connection_secrets
   WHERE owner_id = OLD.owner_id AND owner_id = public.current_owner_id() AND id = OLD.id;
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION public.remover_segredo_do_canal_clickup() FROM PUBLIC;
CREATE TRIGGER remover_segredo_do_canal_clickup BEFORE DELETE ON clickup_notice_channels
  FOR EACH ROW EXECUTE FUNCTION public.remover_segredo_do_canal_clickup();

-- Não guarda conteúdo externo: a mensagem explica por que a cópia deixou a lista.
CREATE TABLE clickup_notice_losses (
  owner_id uuid NOT NULL,
  task_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  lost_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, task_id, connection_id),
  FOREIGN KEY (owner_id, task_id) REFERENCES clickup_task_links (owner_id, id),
  FOREIGN KEY (owner_id, connection_id) REFERENCES connections (owner_id, id)
);
ALTER TABLE clickup_notice_losses ENABLE ROW LEVEL SECURITY;
ALTER TABLE clickup_notice_losses FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON clickup_notice_losses TO app_person
  USING (owner_id = (SELECT current_owner_id())) WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON clickup_notice_losses TO app_person;

-- Quem já tinha listas escolhidas recebe a primeira conferência sem precisar repetir a carga.
INSERT INTO clickup_notice_channels (owner_id, id, connection_id, workspace_id, generation, health)
SELECT origem.owner_id, gen_random_uuid(), origem.connection_id, origem.workspace_id,
       origem.generation, 'suspended'
  FROM (
    SELECT DISTINCT c.owner_id, c.id AS connection_id, l.workspace_id, c.generation
      FROM connections c
      JOIN connection_permissions p ON p.owner_id = c.owner_id AND p.connection_id = c.id
      JOIN clickup_catalog l ON l.owner_id = c.owner_id AND l.connection_id = c.id
     WHERE c.service = 'clickup' AND c.status = 'active' AND p.permission = 'consultar_tarefas'
       AND l.kind = 'list' AND l.selected
  ) AS origem;
INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, connection_id, created_at)
SELECT owner_id, gen_random_uuid(), 'clickup', 'conferirPeriodicaClickUp', id, connection_id, now()
  FROM clickup_notice_channels;
