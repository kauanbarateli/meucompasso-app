-- A cópia do Mac passa a levar a Agenda (MC11-03). As visões não duplicam dados e obedecem às
-- permissões e ao RLS de quem as consulta. Valor de campo é sempre simples, como o motor do
-- cliente exige: o que é objeto ou lista vai como texto em JSON.
--
-- Só vai o que ainda pode aparecer de 30 dias atrás em diante, com um dia de folga pelo fuso. O
-- limite de 90 dias à frente é de quem lê: cortar aqui deixaria de fora o que só entra na janela
-- porque o tempo passou, sem mudança nenhuma no diário.
CREATE VIEW sync_agenda_event_records WITH (security_invoker = true) AS
  SELECT owner_id, id, version, fields
  FROM (
    SELECT e.owner_id, e.id, e.version,
           jsonb_build_object(
             'title', e.definition->>'title',
             'category', e.definition->>'category',
             'location', coalesce(e.definition->>'location', ''),
             'description', coalesce(e.definition->>'description', ''),
             'quando', jsonb_build_object(
               'schedule', e.definition->'schedule',
               'recurrence', e.definition->'recurrence')::text,
             'exceptions_version', coalesce((e.definition->>'exceptions_version')::int, 0),
             'excluido', false
           ) || coalesce((
             SELECT jsonb_object_agg(
               'exception_' || replace(x->>'original_date', '-', '_'),
               jsonb_build_object('replacement', x->'replacement')::text)
             FROM jsonb_array_elements(e.definition->'exceptions') x
           ), '{}'::jsonb) AS fields
    FROM agenda_events e
    WHERE NOT (e.definition ? 'task_id') AND e.deleted_at IS NULL
      AND (e.last_on IS NULL OR e.last_on >= current_date - 31)
  ) eventos
  -- Um registro maior que a página pararia a cópia inteira: a série desse tamanho fica fora.
  WHERE octet_length(fields::text) <= 600000;
GRANT SELECT ON sync_agenda_event_records TO app_person;

CREATE VIEW sync_agenda_reservation_records WITH (security_invoker = true) AS
  SELECT e.owner_id, e.id, e.version,
         jsonb_build_object(
           'task_id', e.definition->>'task_id',
           'quando', (e.definition->'schedule')::text,
           'excluido', false
         ) AS fields
  FROM agenda_events e
  WHERE e.definition ? 'task_id' AND e.deleted_at IS NULL AND e.first_on >= current_date - 31;
GRANT SELECT ON sync_agenda_reservation_records TO app_person;

-- Um só por conta, com o identificador dela, que é o que o comando da preferência anota.
CREATE VIEW sync_agenda_preference_records WITH (security_invoker = true) AS
  SELECT owner_id, owner_id AS id, version,
         jsonb_build_object(
           'filter', jsonb_build_object(
             'own_visible', own_visible,
             'hidden_connections', to_jsonb(hidden_connections))::text,
           'categories', categories::text
         ) AS fields
  FROM agenda_google_preferences;
GRANT SELECT ON sync_agenda_preference_records TO app_person;

-- Os eventos das contas Google, só para leitura. Calendário oculto, conta desconectada e
-- permissão retirada ficam de fora.
CREATE VIEW sync_google_event_records WITH (security_invoker = true) AS
  SELECT e.owner_id, e.id, e.version,
         jsonb_build_object(
           'connection_id', c.id,
           'connection_label', c.label,
           'calendar_id', e.calendar_id,
           'external_id', e.external_id,
           'title', e.title,
           'cancelled', e.cancelled,
           'ical_uid', e.ical_uid,
           'attendees', e.attendees::text,
           'attendees_incomplete', e.attendees_incomplete,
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
