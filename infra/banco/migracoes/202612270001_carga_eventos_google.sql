-- A carga transitória pertence ao calendário e nunca substitui a cópia antes da última página.
CREATE TABLE google_event_loads (
  owner_id uuid NOT NULL,
  calendar_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  generation uuid NOT NULL,
  connection_generation integer NOT NULL,
  base_cursor text,
  full_reload boolean NOT NULL,
  since_at timestamptz NOT NULL,
  page_token text NOT NULL,
  seen_tokens text[] NOT NULL DEFAULT '{}',
  payload jsonb NOT NULL DEFAULT '[]'::jsonb,
  started_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, calendar_id),
  FOREIGN KEY (owner_id, calendar_id) REFERENCES google_calendars (owner_id, id) ON DELETE CASCADE
);
ALTER TABLE google_event_loads ENABLE ROW LEVEL SECURITY;
ALTER TABLE google_event_loads FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON google_event_loads TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON google_event_loads TO app_person;
