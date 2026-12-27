-- O endereço reservado é somente um identificador interno e não pertence ao perfil público.
CREATE OR REPLACE FUNCTION current_owner_profile()
  RETURNS TABLE (name text, email text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT u.name,
      CASE WHEN u.email = u.id::text || '@separada.invalid' THEN NULL ELSE u.email END
    FROM identity."user" u WHERE u.id = public.current_owner_id()
  $$;
