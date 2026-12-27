ALTER TABLE connection_requests DROP CONSTRAINT connection_requests_finalidade_check;
ALTER TABLE connection_requests ADD CONSTRAINT connection_requests_finalidade_check
  CHECK (finalidade IN ('fotos', 'drive', 'drive_amplo', 'gmail', 'gmail_envio'));

CREATE TABLE gmail_drafts (
  owner_id uuid NOT NULL REFERENCES accounts(owner_id) ON DELETE CASCADE,
  id uuid NOT NULL,
  content jsonb NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  changed_at timestamptz NOT NULL,
  channel text NOT NULL,
  PRIMARY KEY (owner_id, id)
);
ALTER TABLE gmail_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE gmail_drafts FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON gmail_drafts TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON gmail_drafts TO app_person;
