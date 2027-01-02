-- O pedido guarda a finalidade para não confundir reconexão e autorização de fotos.
ALTER TABLE connection_requests ADD COLUMN finalidade text CHECK (finalidade IN ('fotos', 'drive', 'drive_amplo'));

-- A cópia antiga não guardava a distinção entre pessoas e recursos. Não a apagamos.
ALTER TABLE google_events ADD COLUMN attendees_verified boolean NOT NULL DEFAULT false;

-- A classificação muda o que a cópia enxerga. Reserve primeiro o contador do titular,
-- aumente a versão de cada evento e anote a mudança antes de reiniciar os cursores.
DO $$
DECLARE titular uuid; anterior bigint; quantidade bigint;
BEGIN
  FOR titular IN SELECT DISTINCT owner_id FROM google_events ORDER BY owner_id LOOP
    INSERT INTO change_counters (owner_id) VALUES (titular)
      ON CONFLICT (owner_id) DO UPDATE SET last_change = change_counters.last_change
      RETURNING last_change INTO anterior;
    WITH mudados AS (
      UPDATE google_events SET version = version + 1
      WHERE owner_id = titular RETURNING id, version
    ), numerados AS (
      SELECT id, version, row_number() OVER (ORDER BY id) AS posicao FROM mudados
    )
    INSERT INTO change_log (owner_id, change_number, entity_type, entity_id, entity_version, operation_id, changed_at)
      SELECT titular, anterior + posicao, 'evento_google', id, version, gen_random_uuid(), now()
      FROM numerados;
    GET DIAGNOSTICS quantidade = ROW_COUNT;
    UPDATE change_counters SET last_change = anterior + quantidade WHERE owner_id = titular;
  END LOOP;
END $$;


-- Uma próxima leitura completa reaplica a classificação, sem antecipar tentativas em espera.
UPDATE google_calendars SET sync_cursor = NULL, synced_at = NULL, version = version + 1 WHERE visible;
-- Páginas antigas podem conter recursos; a geração impossível força a retomada do zero.
UPDATE google_event_loads SET connection_generation = 0, version = version + 1;
UPDATE jobs SET run_at = LEAST(run_at, now()), version = version + 1
 WHERE kind = 'conexoes' AND entity_type = 'sincronizarEventosDoGoogle'
   AND status = 'pending' AND attempts = 0
   AND EXISTS (SELECT 1 FROM google_calendars g WHERE g.owner_id = jobs.owner_id
     AND g.id = jobs.connection_id AND g.visible AND g.sync_failures = 0);

-- A cópia offline respeita a mesma classificação da leitura online.
CREATE OR REPLACE VIEW sync_google_event_records WITH (security_invoker = true) AS
  SELECT e.owner_id, e.id, e.version,
         jsonb_build_object(
           'connection_id', c.id,
           'connection_label', c.label,
           'calendar_id', e.calendar_id,
           'external_id', e.external_id,
           'title', e.title,
           'cancelled', e.cancelled,
           'ical_uid', e.ical_uid,
           'attendees', (CASE WHEN e.attendees_verified THEN e.attendees ELSE '[]'::jsonb END)::text,
           'attendees_incomplete', CASE WHEN e.attendees_verified THEN e.attendees_incomplete ELSE true END,
           'self_response', e.self_response,
           'location', e.location,
           'meeting_url', e.meeting_url,
           'start_day', e.start_day::text,
           'start_at', to_char(e.start_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
           'start_zone', e.start_zone,
           'end_day', e.end_day::text,
           'end_at', to_char(e.end_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
           'end_zone', e.end_zone,
           'series_id', e.series_id,
           'original_start', e.original_start::text,
           'recurrence', to_jsonb(e.recurrence)::text,
           'event_changed_at', to_char(e.changed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
         ) AS fields
  FROM google_events e
  JOIN google_calendars g ON g.owner_id = e.owner_id AND g.id = e.calendar_id
  JOIN connections c ON c.owner_id = g.owner_id AND c.id = g.connection_id
  JOIN connection_permissions p ON p.owner_id = c.owner_id AND p.connection_id = c.id
  WHERE g.visible AND c.status <> 'disconnected'
    AND p.permission = 'consultar_eventos' AND p.granted AND p.disabled_at IS NULL
    AND (cardinality(e.recurrence) > 0 OR coalesce(greatest(
           e.end_day, e.end_at::date, e.start_day, e.start_at::date,
           (e.original_start->>'date')::date,
           (e.original_start->>'date_time')::timestamptz::date
         ), current_date) >= current_date - 31);
GRANT SELECT ON sync_google_event_records TO app_person;
