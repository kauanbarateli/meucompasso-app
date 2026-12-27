-- Vínculos do projeto com registros de outros módulos (MC08-03, ADR 0099). Só tipo e
-- identificador: título e conteúdo são lidos da fonte na hora, e nunca se copiam para cá.
CREATE TABLE project_links (
  owner_id uuid NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  project_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind ~ '^[a-z][a-z_]{0,39}$'),
  target_id uuid NOT NULL,
  removed_at timestamptz,
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id),
  -- Sem cascata: quem apaga um projeto apaga antes os vínculos, e o diário conta a saída.
  FOREIGN KEY (owner_id, project_id) REFERENCES projects (owner_id, id)
);
-- O mesmo registro aparece uma vez em cada projeto; o desligado não ocupa o lugar.
CREATE UNIQUE INDEX project_links_um_por_registro
  ON project_links (owner_id, project_id, kind, target_id) WHERE removed_at IS NULL;
CREATE INDEX project_links_por_registro ON project_links (owner_id, kind, target_id);

ALTER TABLE project_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_links FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON project_links TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON project_links TO app_person;
