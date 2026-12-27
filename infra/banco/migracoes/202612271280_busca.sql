-- A busca (MC23-01, ADR 0098). O índice guarda só palavras, sem acento nem maiúscula, e é
-- derivado: quem mostra relê o registro na fonte. Os abertos guardam tipo, identificador e hora.
CREATE TABLE search_entries (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  entity_type text NOT NULL CHECK (entity_type ~ '^[a-z0-9_]{1,40}$'),
  entity_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  title_words text NOT NULL,
  words text NOT NULL,
  changed_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, entity_type, entity_id)
);

CREATE TABLE search_recents (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  entity_type text NOT NULL CHECK (entity_type ~ '^[a-z0-9_]{1,40}$'),
  entity_id uuid NOT NULL,
  opened_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, id),
  UNIQUE (owner_id, entity_type, entity_id)
);

ALTER TABLE search_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE search_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON search_entries TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON search_entries TO app_person;

ALTER TABLE search_recents ENABLE ROW LEVEL SECURITY;
ALTER TABLE search_recents FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON search_recents TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON search_recents TO app_person;

-- O que já existia: um trabalho por conta com registro, que monta o índice em páginas.
INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
SELECT owner_id, gen_random_uuid(), 'busca', 'indice', owner_id, now()
  FROM (
    SELECT owner_id FROM tasks
    UNION SELECT owner_id FROM notes
    UNION SELECT owner_id FROM projects
    UNION SELECT owner_id FROM works
  ) AS com_registro;
