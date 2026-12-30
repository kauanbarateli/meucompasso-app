-- A pessoa exporta apenas o próprio pedido e o próprio prazo de separação.
CREATE FUNCTION current_owner_email_state()
  RETURNS TABLE (pending_address text, pending_at timestamptz, separated_at timestamptz, expires_at timestamptz, expired_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT p.address, p.requested_at, s.separated_at, s.expires_at, s.expired_at
    FROM (SELECT public.current_owner_id() AS owner_id) a
    LEFT JOIN identity.pending_email_change p ON p.owner_id = a.owner_id
    LEFT JOIN identity.separated_access s ON s.user_id = a.owner_id
    WHERE a.owner_id IS NOT NULL AND (p.owner_id IS NOT NULL OR s.user_id IS NOT NULL)
  $$;
REVOKE EXECUTE ON FUNCTION current_owner_email_state() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION current_owner_email_state() TO app_person;
