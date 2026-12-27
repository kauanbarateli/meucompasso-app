CREATE OR REPLACE FUNCTION delete_current_account()
  RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    DELETE FROM identity.email_outbox WHERE owner_id = public.current_owner_id();
    DELETE FROM public.accounts WHERE owner_id = public.current_owner_id()
  $$;
