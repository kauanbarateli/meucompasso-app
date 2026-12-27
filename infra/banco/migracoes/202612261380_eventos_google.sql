-- O cursor pertence a um calendário de uma conexão e só avança com todas as páginas.
ALTER TABLE google_calendars ADD COLUMN sync_cursor text;
ALTER TABLE google_calendars ADD COLUMN synced_at timestamptz;
ALTER TABLE google_calendars ADD COLUMN sync_failures integer NOT NULL DEFAULT 0 CHECK (sync_failures BETWEEN 0 AND 7);

CREATE TABLE google_events (
  owner_id uuid NOT NULL,
  id uuid NOT NULL,
  calendar_id uuid NOT NULL,
  external_id text NOT NULL,
  title text,
  cancelled boolean NOT NULL DEFAULT false,
  start_day date,
  start_at timestamptz,
  start_zone text,
  end_day date,
  end_at timestamptz,
  end_zone text,
  series_id text,
  original_start jsonb,
  recurrence text[] NOT NULL DEFAULT '{}',
  changed_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, id),
  UNIQUE (owner_id, calendar_id, external_id),
  FOREIGN KEY (owner_id, calendar_id) REFERENCES google_calendars (owner_id, id) ON DELETE CASCADE,
  CHECK (start_day IS NULL OR start_at IS NULL),
  CHECK (end_day IS NULL OR end_at IS NULL)
);
ALTER TABLE google_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE google_events FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON google_events TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON google_events TO app_person;
