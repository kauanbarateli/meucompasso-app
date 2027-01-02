CREATE TABLE agenda_events (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id) ON DELETE CASCADE,
  id uuid NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
  first_on date NOT NULL,
  last_on date CHECK (last_on >= first_on),
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  deleted_at timestamptz,
  PRIMARY KEY (owner_id, id)
);

-- Janela civil aproximada: a projeção aplica os fusos, a duração e a regra de repetição.
CREATE INDEX agenda_events_visiveis ON agenda_events (owner_id, first_on) WHERE deleted_at IS NULL;
CREATE INDEX agenda_events_excluidos ON agenda_events (owner_id, deleted_at) WHERE deleted_at IS NOT NULL;

ALTER TABLE agenda_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE agenda_events FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON agenda_events TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));

GRANT SELECT, INSERT, UPDATE, DELETE ON agenda_events TO app_person;
