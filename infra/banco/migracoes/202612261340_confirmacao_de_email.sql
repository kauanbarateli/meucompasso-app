-- A pessoa só consulta o estado do endereço da própria sessão.
CREATE FUNCTION current_owner_email_confirmed()
  RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$ SELECT u."emailVerified" FROM identity."user" u WHERE u.id = public.current_owner_id() $$;

REVOKE EXECUTE ON FUNCTION current_owner_email_confirmed() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION current_owner_email_confirmed() TO app_person;
