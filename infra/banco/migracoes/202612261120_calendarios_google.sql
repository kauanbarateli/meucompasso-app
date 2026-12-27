-- Cópia da lista de calendários da conta Google e escolhas do titular (MC09-01).
CREATE TABLE google_calendars (
  owner_id uuid NOT NULL,
  id uuid NOT NULL,
  connection_id uuid NOT NULL,
  external_id text NOT NULL,
  -- Apagar a cópia vencida pode limpar o nome sem apagar uma escolha da pessoa.
  name text,
  visible boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id),
  UNIQUE (owner_id, connection_id, external_id),
  FOREIGN KEY (owner_id, connection_id) REFERENCES connections (owner_id, id)
);

ALTER TABLE google_calendars ENABLE ROW LEVEL SECURITY;
ALTER TABLE google_calendars FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON google_calendars TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON google_calendars TO app_person;
