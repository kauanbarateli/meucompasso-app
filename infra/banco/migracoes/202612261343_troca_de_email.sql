-- O endereço atual permanece válido até a prova do novo endereço.
CREATE TABLE identity.pending_email_change (
  owner_id uuid PRIMARY KEY REFERENCES identity."user" (id) ON DELETE CASCADE,
  address text NOT NULL,
  requested_at timestamptz NOT NULL
);
ALTER TABLE identity.pending_email_change ENABLE ROW LEVEL SECURITY;
CREATE POLICY servico ON identity.pending_email_change TO app_service USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON identity.pending_email_change TO app_service;

CREATE FUNCTION current_owner_email_change_pending()
  RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp AS $$
    SELECT EXISTS (SELECT 1 FROM identity.pending_email_change WHERE owner_id = public.current_owner_id())
  $$;
REVOKE EXECUTE ON FUNCTION current_owner_email_change_pending() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION current_owner_email_change_pending() TO app_person;
