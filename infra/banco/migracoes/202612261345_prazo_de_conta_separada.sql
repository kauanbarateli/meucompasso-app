-- O executor recebe apenas a contagem; a função não apaga dados de nenhuma conta.
CREATE FUNCTION identity.mark_expired_separated(cutoff timestamptz, batch_size integer)
  RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE total bigint;
BEGIN
  WITH vencidas AS (
    SELECT user_id FROM identity.separated_access
    WHERE expired_at IS NULL AND expires_at <= least(cutoff, clock_timestamp())
    ORDER BY expires_at LIMIT greatest(0, least(batch_size, 1000)) FOR UPDATE SKIP LOCKED
  )
  UPDATE identity.separated_access s SET expired_at = least(cutoff, clock_timestamp())
    FROM vencidas v WHERE s.user_id = v.user_id AND s.expired_at IS NULL;
  GET DIAGNOSTICS total = ROW_COUNT;
  RETURN total;
END $$;
REVOKE EXECUTE ON FUNCTION identity.mark_expired_separated(timestamptz, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.mark_expired_separated(timestamptz, integer) TO app_worker;
