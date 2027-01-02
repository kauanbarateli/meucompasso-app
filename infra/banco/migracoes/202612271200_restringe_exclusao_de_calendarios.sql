-- Quem apaga calendário escolhe explicitamente quais eventos e cargas saem junto.
ALTER TABLE google_events DROP CONSTRAINT google_events_owner_id_calendar_id_fkey;
ALTER TABLE google_events ADD CONSTRAINT google_events_owner_id_calendar_id_fkey
  FOREIGN KEY (owner_id, calendar_id) REFERENCES google_calendars (owner_id, id);
ALTER TABLE google_event_loads DROP CONSTRAINT google_event_loads_owner_id_calendar_id_fkey;
ALTER TABLE google_event_loads ADD CONSTRAINT google_event_loads_owner_id_calendar_id_fkey
  FOREIGN KEY (owner_id, calendar_id) REFERENCES google_calendars (owner_id, id);
