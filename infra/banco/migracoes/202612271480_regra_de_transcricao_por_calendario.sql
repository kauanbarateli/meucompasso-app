-- As escolhas de envio não são as escolhas de exibição da Agenda.
CREATE TABLE meeting_calendar_rules (
  owner_id uuid NOT NULL,
  id uuid NOT NULL,
  calendar_id uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL DEFAULT 'web',
  PRIMARY KEY (owner_id, id),
  UNIQUE (owner_id, calendar_id),
  FOREIGN KEY (owner_id, calendar_id) REFERENCES google_calendars(owner_id, id) ON DELETE CASCADE
);
ALTER TABLE meeting_calendar_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_calendar_rules FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON meeting_calendar_rules TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON meeting_calendar_rules TO app_person;

-- A referência é opaca, limitada à instalação e à versão da regra e da ocorrência.
CREATE TABLE meeting_occurrence_refs (
  owner_id uuid NOT NULL,
  id uuid NOT NULL,
  rule_id uuid NOT NULL,
  rule_version integer NOT NULL CHECK (rule_version > 0),
  device_id text NOT NULL CHECK (device_id ~ '^[A-Za-z0-9_-]{43}$'),
  occurrence_key text NOT NULL,
  occurrence_version text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, id),
  FOREIGN KEY (owner_id, rule_id) REFERENCES meeting_calendar_rules(owner_id, id) ON DELETE CASCADE,
  CHECK (ends_at >= starts_at),
  CHECK (expires_at <= ends_at + interval '30 days')
);
ALTER TABLE meeting_occurrence_refs ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_occurrence_refs FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON meeting_occurrence_refs TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON meeting_occurrence_refs TO app_person;
CREATE INDEX meeting_occurrence_refs_expiry ON meeting_occurrence_refs(owner_id, expires_at);

-- As transcrições recebidas continuam legíveis mesmo quando uma regra desaparece.
ALTER TABLE meeting_publications DROP CONSTRAINT meeting_publications_mode_check;
ALTER TABLE meeting_publications ADD COLUMN rule_id uuid;
ALTER TABLE meeting_publications ADD COLUMN rule_version integer;
ALTER TABLE meeting_publications ADD COLUMN occurrence_ref uuid;
ALTER TABLE meeting_publications ADD CONSTRAINT meeting_publications_mode_check CHECK (
  (mode = 'manual' AND rule_id IS NULL AND rule_version IS NULL AND occurrence_ref IS NULL)
  OR (mode = 'calendar' AND rule_id IS NOT NULL AND rule_version IS NOT NULL AND rule_version > 0
      AND occurrence_ref IS NOT NULL AND device_id IS NOT NULL AND device_id ~ '^[A-Za-z0-9_-]{43}$')
);

-- O vínculo manual é uma escolha, nunca uma inferência pelo título ou pelo horário.
CREATE TABLE meeting_event_links (
  owner_id uuid NOT NULL,
  document_id uuid NOT NULL,
  calendar_id uuid NOT NULL,
  occurrence_key text NOT NULL,
  occurrence_version text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, document_id),
  FOREIGN KEY (owner_id, document_id) REFERENCES drive_transcripts(owner_id, id) ON DELETE CASCADE,
  FOREIGN KEY (owner_id, calendar_id) REFERENCES google_calendars(owner_id, id) ON DELETE CASCADE,
  CHECK (ends_at >= starts_at)
);
ALTER TABLE meeting_event_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_event_links FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON meeting_event_links TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON meeting_event_links TO app_person;
