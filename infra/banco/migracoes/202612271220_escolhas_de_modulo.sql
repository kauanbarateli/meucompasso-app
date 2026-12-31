-- Ocultar e desativar módulo, por pessoa (MC04-03, ADR 0095). Ocultar é só do menu; desativar para
-- comandos, trabalhos, blocos, avisos e conexões. Os dados do módulo não são tocados.
CREATE TABLE module_settings (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  module text NOT NULL CHECK (module ~ '^[a-z0-9_-]{1,40}$'),
  hidden boolean NOT NULL DEFAULT false,
  disabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id),
  UNIQUE (owner_id, module)
);

ALTER TABLE module_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE module_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON module_settings TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON module_settings TO app_person;

-- Quem desativou um módulo precisa sempre conseguir reativar: a operação não desliga as escolhas.
ALTER TABLE operation_switches.changes
  ADD CONSTRAINT escolhas_nunca_desligam CHECK (kind <> 'module' OR target <> 'modulos');
