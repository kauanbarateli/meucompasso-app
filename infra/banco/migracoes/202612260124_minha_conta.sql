-- Nome e e-mail da própria pessoa, sem abrir o esquema da identidade ao papel dela. A função
-- roda como quem a criou e só enxerga o titular da transação: não recebe identificador.
CREATE FUNCTION current_owner_profile()
  RETURNS TABLE (name text, email text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$ SELECT u.name, u.email FROM identity."user" u WHERE u.id = public.current_owner_id() $$;

REVOKE EXECUTE ON FUNCTION current_owner_profile() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION current_owner_profile() TO app_person;
