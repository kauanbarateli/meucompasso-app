-- Escolhas da pessoa são independentes da cópia que pode ser refeita pelo Google.
CREATE TABLE agenda_google_preferences (
  owner_id uuid PRIMARY KEY REFERENCES accounts (owner_id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version > 1),
  own_visible boolean NOT NULL DEFAULT true,
  hidden_connections uuid[] NOT NULL DEFAULT '{}',
  categories jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(categories) = 'object'),
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL
);
ALTER TABLE agenda_google_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE agenda_google_preferences FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON agenda_google_preferences TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON agenda_google_preferences TO app_person;
