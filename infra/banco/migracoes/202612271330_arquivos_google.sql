-- Só a referência ao original: nome e conteúdo continuam exclusivamente no Google.
CREATE TABLE google_drive_items (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  connection_id uuid,
  external_id text NOT NULL CHECK (length(external_id) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'unavailable')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id),
  UNIQUE (owner_id, connection_id, external_id),
  FOREIGN KEY (owner_id, connection_id) REFERENCES connections (owner_id, id)
    ON DELETE SET NULL (connection_id)
);
ALTER TABLE google_drive_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE google_drive_items FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON google_drive_items TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON google_drive_items TO app_person;
