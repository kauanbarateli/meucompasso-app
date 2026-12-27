-- Sem executor configurado, a trilha não deve bloquear desenvolvimento nem teste.
ALTER TABLE recovery.copy_control ADD COLUMN configured boolean NOT NULL DEFAULT false;
ALTER TABLE recovery.copy_control ALTER COLUMN protection_enabled SET DEFAULT false;
UPDATE recovery.copy_control SET protection_enabled = false WHERE configured = false;
CREATE OR REPLACE FUNCTION recovery.write_blocked() RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT c.configured AND c.protection_enabled AND EXISTS (
    SELECT 1 FROM recovery.changes WHERE recorded_at <= clock_timestamp() - interval '54 minutes'
  ) FROM recovery.copy_control c WHERE c.only_row
$$;

-- A conferência pega carona na tomada da fila, sem nova viagem do serviço ao banco.
CREATE FUNCTION recovery.observe_copy(observed timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ligada boolean;
  antiga timestamptz;
  quantidade bigint;
  item record;
  anterior boolean;
  ativa boolean;
  saida jsonb := '[]'::jsonb;
BEGIN
  SELECT configured INTO ligada FROM recovery.copy_control WHERE only_row;
  IF ligada IS DISTINCT FROM true THEN RETURN saida; END IF;
  SELECT min(recorded_at), count(*) INTO antiga, quantidade FROM recovery.changes;
  FOR item IN SELECT * FROM (VALUES
    ('copia_atrasada'::text, interval '30 minutes'),
    ('copia_incidente'::text, interval '45 minutes')
  ) AS limites(codigo, prazo) LOOP
    SELECT active INTO anterior FROM recovery.copy_episodes WHERE code = item.codigo FOR UPDATE;
    IF anterior IS NULL THEN RAISE EXCEPTION 'episódio da cópia ausente'; END IF;
    ativa := antiga IS NOT NULL AND antiga <= observed - item.prazo;
    IF ativa IS DISTINCT FROM anterior THEN
      UPDATE recovery.copy_episodes SET active = ativa WHERE code = item.codigo;
      IF ativa THEN
        INSERT INTO recovery.copy_alerts(code, count, observed_at)
          VALUES (item.codigo, least(quantidade, 2147483647)::integer, observed);
        saida := saida || jsonb_build_array(jsonb_build_object(
          'codigo', item.codigo, 'contagem', least(quantidade, 2147483647)::integer,
          'horario', observed));
      END IF;
    END IF;
  END LOOP;
  RETURN saida;
END $$;
REVOKE ALL ON FUNCTION recovery.observe_copy(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION recovery.observe_copy(timestamptz) TO app_worker;
GRANT EXECUTE ON FUNCTION recovery.write_blocked() TO app_worker;

-- Cada lote confirma antes do próximo, inclusive os vínculos antigos de atividade.
CREATE OR REPLACE FUNCTION activity_private.purge_useful_activity(today date) RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH cutoff AS (
    SELECT least(today, (statement_timestamp() AT TIME ZONE 'UTC')::date) - 90 AS day
  ), removed AS (
    DELETE FROM activity_private.useful_activity WHERE ctid IN (
      SELECT ctid FROM activity_private.useful_activity WHERE day < (SELECT day FROM cutoff) LIMIT 1000
    ) RETURNING 1
  ), cleared AS (
    UPDATE public.operation_receipts SET activity_day = NULL, activity_series = NULL
    WHERE ctid IN (
      SELECT ctid FROM public.operation_receipts WHERE activity_day < (SELECT day FROM cutoff) LIMIT 1000
    ) RETURNING 1
  )
  SELECT ((SELECT count(*) FROM removed) + (SELECT count(*) FROM cleared))::integer
$$;
