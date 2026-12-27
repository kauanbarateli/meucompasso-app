-- A marca é da operação. O papel da pessoa não lê nem altera esta tabela ou função.
CREATE SCHEMA activity_private;
GRANT USAGE ON SCHEMA activity_private TO app_person, app_worker;
CREATE TABLE activity_private.test_accounts (
  owner_id uuid PRIMARY KEY REFERENCES accounts(owner_id) ON DELETE CASCADE
);
CREATE FUNCTION activity_private.mark_test_account(titular uuid) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM public.accounts WHERE owner_id = titular) THEN RETURN false; END IF;
  INSERT INTO activity_private.test_accounts(owner_id) VALUES (titular) ON CONFLICT DO NOTHING;
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION activity_private.mark_test_account(uuid) FROM PUBLIC;

-- A atividade é uma projeção de recibos, fora das entidades versionadas do produto.
CREATE TABLE activity_private.useful_activity (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id) ON DELETE CASCADE,
  day date NOT NULL,
  series text NOT NULL CHECK (series ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY (owner_id, series, day)
);
CREATE INDEX useful_activity_por_serie ON activity_private.useful_activity (series, day, owner_id);
ALTER TABLE activity_private.useful_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_private.useful_activity FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON activity_private.useful_activity TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT ON activity_private.useful_activity TO app_person;

-- Estes metadados permitem reconstruir a projeção enquanto o recibo existir. Ficam fora do
-- recibo de rede e dos privilégios de leitura da fila.
ALTER TABLE operation_receipts
  ADD COLUMN activity_day date,
  ADD COLUMN activity_series text,
  ADD CONSTRAINT operation_receipts_atividade CHECK (
    (activity_day IS NULL AND activity_series IS NULL)
    OR (activity_day IS NOT NULL AND activity_series IS NOT NULL AND result = 'applied')
  ) NOT VALID;

CREATE INDEX operation_receipts_por_dia_de_atividade ON operation_receipts (activity_day)
  WHERE activity_day IS NOT NULL;

CREATE TABLE activity_private.action_series (
  series text PRIMARY KEY CHECK (series ~ '^[0-9a-f]{64}$'),
  commands text[] NOT NULL,
  closes_on date,
  finalized boolean NOT NULL DEFAULT false
);

-- A lista cruza com recibos que já tinham uma ação útil, mesmo quando a série era outra.
CREATE FUNCTION activity_private.project_useful_activity(
  version_of_actions text, useful_commands text[], today date, through_day date, only_owner uuid
) RETURNS void LANGUAGE sql SET search_path = pg_catalog, public AS $$
  INSERT INTO activity_private.useful_activity (owner_id, day, series)
  SELECT DISTINCT r.owner_id, r.activity_day, version_of_actions
  FROM public.operation_receipts r
  WHERE r.activity_day >= today - 90
    AND r.recorded_at < ((through_day + 1)::timestamp AT TIME ZONE 'UTC')
    AND (only_owner IS NULL OR r.owner_id = only_owner)
    AND (CASE WHEN useful_commands IS NULL THEN r.activity_series = version_of_actions
              ELSE r.command = ANY(useful_commands) END)
  ON CONFLICT DO NOTHING
$$;
REVOKE ALL ON FUNCTION activity_private.project_useful_activity(text, text[], date, date, uuid) FROM PUBLIC;

CREATE TABLE activity_private.active_people_daily (
  series text NOT NULL CHECK (series ~ '^[0-9a-f]{64}$'),
  day date NOT NULL,
  active_people integer NOT NULL,
  -- Um grupo pequeno fica nulo já no banco, inclusive depois de uma exclusão.
  first_actions integer,
  days_to_first integer,
  returned_day_1 integer,
  returned_day_7 integer,
  deleted_active integer NOT NULL DEFAULT 0,
  PRIMARY KEY (series, day)
);
GRANT SELECT (series, day, active_people, first_actions, days_to_first, returned_day_1,
              returned_day_7) ON activity_private.active_people_daily TO app_worker;

CREATE FUNCTION activity_private.active_people_counts(
  version_of_actions text, from_day date, through_day date, as_of_day date, except_owner uuid
) RETURNS TABLE (
  day date, active_people integer, first_actions integer, days_to_first integer,
  returned_day_1 integer, returned_day_7 integer
) LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  WITH activity AS MATERIALIZED (
    SELECT a.owner_id, a.day, (c.created_at AT TIME ZONE c.timezone)::date AS joined
    FROM activity_private.useful_activity a JOIN public.accounts c USING (owner_id)
    WHERE a.series = version_of_actions AND NOT EXISTS (SELECT FROM activity_private.test_accounts t WHERE t.owner_id = a.owner_id) AND a.day <= as_of_day
      AND a.owner_id IS DISTINCT FROM except_owner
  ), first_action AS (
    SELECT owner_id, min(day) AS day, greatest(min(day) - min(joined), 0) AS waiting
    FROM activity GROUP BY owner_id
  ), cohorts AS (
    SELECT f.day, count(*)::integer AS first_actions, sum(f.waiting)::integer AS days_to_first,
           count(d1.owner_id)::integer AS returned_day_1, count(d7.owner_id)::integer AS returned_day_7
    FROM first_action f
    LEFT JOIN activity d1 ON d1.owner_id = f.owner_id AND d1.day = f.day + 1
    LEFT JOIN activity d7 ON d7.owner_id = f.owner_id AND d7.day = f.day + 7
    WHERE f.day BETWEEN from_day AND through_day
    GROUP BY f.day
  ), calendar AS (
    SELECT from_day + offset_days AS day
    FROM generate_series(0, through_day - from_day) AS offset_days
  ), rolling AS (
    SELECT d.day, count(DISTINCT a.owner_id)::integer AS active_people
    FROM calendar d LEFT JOIN activity a ON a.day BETWEEN d.day - 29 AND d.day
    GROUP BY d.day
  )
  SELECT r.day, r.active_people,
         CASE WHEN c.first_actions >= 5 THEN c.first_actions END,
         CASE WHEN c.first_actions >= 5 THEN c.days_to_first END,
         CASE WHEN c.first_actions >= 5 THEN c.returned_day_1 END,
         CASE WHEN c.first_actions >= 5 THEN c.returned_day_7 END
  FROM rolling r LEFT JOIN cohorts c USING (day)
$$;
REVOKE ALL ON FUNCTION activity_private.active_people_counts(text, date, date, date, uuid) FROM PUBLIC;

CREATE FUNCTION activity_private.publish_series(
  version_of_actions text, useful_commands text[], today date, through_day date
) RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  first_recorded date;
  first_total date;
  last_total date;
  start_day date;
BEGIN
  PERFORM activity_private.project_useful_activity(version_of_actions, useful_commands, today, through_day, NULL);
  SELECT min(day) INTO first_recorded FROM activity_private.useful_activity WHERE series = version_of_actions;
  SELECT min(day), max(day) INTO first_total, last_total
  FROM activity_private.active_people_daily WHERE series = version_of_actions;
  -- Volta 68 dias a partir da última visita, para incluir ações offline e os retornos D7.
  start_day := greatest(
    least(first_recorded, first_total, through_day), least(last_total, through_day) - 68
  );
  INSERT INTO activity_private.active_people_daily AS totals (
    series, day, active_people, first_actions, days_to_first, returned_day_1, returned_day_7
  )
  SELECT version_of_actions, c.day, c.active_people + coalesce((
    SELECT sum(d.deleted_active)::integer FROM activity_private.active_people_daily d
    WHERE d.series = version_of_actions AND d.day BETWEEN c.day - 29 AND c.day
  ), 0), c.first_actions, c.days_to_first, c.returned_day_1, c.returned_day_7
  FROM activity_private.active_people_counts(version_of_actions, start_day, through_day, through_day, NULL) c
  ON CONFLICT (series, day) DO UPDATE SET
    active_people = EXCLUDED.active_people,
    first_actions = EXCLUDED.first_actions,
    days_to_first = EXCLUDED.days_to_first,
    returned_day_1 = EXCLUDED.returned_day_1,
    returned_day_7 = EXCLUDED.returned_day_7
  WHERE (totals.active_people, totals.first_actions, totals.days_to_first,
         totals.returned_day_1, totals.returned_day_7) IS DISTINCT FROM
        (EXCLUDED.active_people, EXCLUDED.first_actions, EXCLUDED.days_to_first,
         EXCLUDED.returned_day_1, EXCLUDED.returned_day_7);
END
$$;
REVOKE ALL ON FUNCTION activity_private.publish_series(text, text[], date, date) FROM PUBLIC;

CREATE FUNCTION activity_private.roll_up_active_people(
  version_of_actions text, today date, useful_commands text[] DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  definition record;
  switch_day date;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('active_people_daily'));
  IF useful_commands IS NOT NULL AND NOT EXISTS (
    SELECT FROM activity_private.action_series WHERE series = version_of_actions
  ) THEN
    SELECT least(today, min((recorded_at AT TIME ZONE 'UTC')::date)) INTO switch_day
    FROM public.operation_receipts WHERE activity_series = version_of_actions;
    UPDATE activity_private.action_series SET closes_on = switch_day WHERE closes_on IS NULL;
    INSERT INTO activity_private.action_series (series, commands) VALUES (version_of_actions, useful_commands);
  END IF;
  UPDATE activity_private.active_people_daily
  SET deleted_active = 0
  WHERE day < today - 29 AND deleted_active > 0;
  FOR definition IN
    SELECT series, commands, closes_on
    FROM activity_private.action_series
    WHERE NOT finalized AND (series = version_of_actions OR closes_on IS NOT NULL)
    UNION ALL
    SELECT version_of_actions, NULL, NULL
    WHERE NOT EXISTS (SELECT FROM activity_private.action_series WHERE series = version_of_actions)
  LOOP
    PERFORM activity_private.publish_series(
      definition.series, definition.commands, today, least(today, definition.closes_on)
    );
    IF definition.closes_on < today THEN
      UPDATE activity_private.action_series SET finalized = true WHERE series = definition.series;
    END IF;
  END LOOP;
END
$$;
REVOKE ALL ON FUNCTION activity_private.roll_up_active_people(text, date, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION activity_private.roll_up_active_people(text, date, text[]) TO app_worker;

CREATE FUNCTION activity_private.purge_useful_activity(today date) RETURNS integer
  LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH cutoff AS (
    SELECT least(today, (statement_timestamp() AT TIME ZONE 'UTC')::date) - 90 AS day
  ), removed AS (
    DELETE FROM activity_private.useful_activity
    WHERE day < (SELECT day FROM cutoff) RETURNING 1
  ), cleared AS (
    UPDATE public.operation_receipts SET activity_day = NULL, activity_series = NULL
    WHERE activity_day < (SELECT day FROM cutoff)
  )
  SELECT count(*)::integer FROM removed
$$;
REVOKE ALL ON FUNCTION activity_private.purge_useful_activity(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION activity_private.purge_useful_activity(date) TO app_worker;

-- Antes de travar a linha da conta: a apuração pode precisar dela para a chave estrangeira.
CREATE FUNCTION activity_private.lock_activity_for_deletion() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('active_people_daily'));
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION activity_private.lock_activity_for_deletion() FROM PUBLIC;
CREATE TRIGGER lock_activity_before_deletion BEFORE DELETE ON accounts
  FOR EACH STATEMENT EXECUTE FUNCTION activity_private.lock_activity_for_deletion();

CREATE FUNCTION activity_private.archive_deleted_activity() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  today date := (statement_timestamp() AT TIME ZONE 'UTC')::date;
  last_day date;
  first_day date;
  definition record;
BEGIN
  IF EXISTS (SELECT FROM activity_private.test_accounts WHERE owner_id = OLD.owner_id) THEN
    DELETE FROM public.operation_receipts WHERE owner_id = OLD.owner_id;
    RETURN OLD;
  END IF;
  FOR definition IN
    SELECT series, commands, closes_on
    FROM activity_private.action_series
    UNION ALL
    SELECT origem.series, NULL, NULL FROM (
      SELECT series FROM activity_private.useful_activity WHERE owner_id = OLD.owner_id
      UNION
      SELECT activity_series FROM public.operation_receipts
      WHERE owner_id = OLD.owner_id AND activity_day IS NOT NULL
    ) origem
    WHERE NOT EXISTS (SELECT FROM activity_private.action_series s WHERE s.series = origem.series)
  LOOP
    last_day := least(today, definition.closes_on);
    PERFORM activity_private.project_useful_activity(definition.series, definition.commands, today, last_day, OLD.owner_id);
    SELECT min(day) INTO first_day FROM activity_private.useful_activity
    WHERE owner_id = OLD.owner_id AND series = definition.series;
    IF first_day IS NULL THEN CONTINUE; END IF;

    -- Antes da cascata, publica a série e guarda só a contribuição no dia da exclusão.
    IF definition.closes_on IS NULL OR definition.closes_on >= today THEN
      PERFORM activity_private.publish_series(definition.series, definition.commands, today, today);
      IF EXISTS (
        SELECT FROM activity_private.useful_activity a
        WHERE a.owner_id = OLD.owner_id AND a.series = definition.series
          AND a.day BETWEEN today - 29 AND today
      ) THEN
        UPDATE activity_private.active_people_daily
        SET deleted_active = deleted_active + 1
        WHERE series = definition.series AND day = today;
      END IF;
    END IF;

    -- Métricas de coorte nunca retêm informação da pessoa excluída.
    UPDATE activity_private.active_people_daily totals SET
      first_actions = c.first_actions, days_to_first = c.days_to_first,
      returned_day_1 = c.returned_day_1, returned_day_7 = c.returned_day_7
    FROM activity_private.active_people_counts(definition.series, first_day, last_day, last_day, OLD.owner_id) c
    WHERE totals.series = definition.series AND totals.day = c.day;
  END LOOP;
  DELETE FROM public.operation_receipts WHERE owner_id = OLD.owner_id;
  RETURN OLD;
END
$$;
REVOKE ALL ON FUNCTION activity_private.archive_deleted_activity() FROM PUBLIC;
CREATE TRIGGER archive_activity_before_deletion BEFORE DELETE ON accounts
  FOR EACH ROW EXECUTE FUNCTION activity_private.archive_deleted_activity();
