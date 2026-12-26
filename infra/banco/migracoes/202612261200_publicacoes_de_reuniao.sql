CREATE TABLE meeting_publications (
  owner_id uuid NOT NULL REFERENCES accounts(owner_id),
  id uuid NOT NULL,
  session_id uuid NOT NULL,
  client_id text NOT NULL,
  notice_version text NOT NULL CHECK (char_length(notice_version) BETWEEN 1 AND 64),
  authorized_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  document_id uuid,
  digest bytea CHECK (octet_length(digest) = 32),
  PRIMARY KEY (owner_id, id),
  UNIQUE (owner_id, session_id),
  UNIQUE (owner_id, document_id),
  CHECK ((document_id IS NULL) = (digest IS NULL))
);
ALTER TABLE meeting_publications ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_publications FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON meeting_publications TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON meeting_publications TO app_person;
