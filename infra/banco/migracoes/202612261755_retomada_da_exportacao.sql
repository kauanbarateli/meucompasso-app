ALTER TABLE account_exports
  ADD COLUMN cleanup_retry_at timestamptz,
  ADD COLUMN cleanup_retries integer NOT NULL DEFAULT 0 CHECK (cleanup_retries BETWEEN 0 AND 3);

-- O papel da pessoa recebe somente a projeção das suas concessões vigentes.
CREATE FUNCTION current_owner_export_apps()
  RETURNS TABLE (ordinal bigint, name text, capabilities text[], authorized_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT row_number() OVER (ORDER BY consent."updatedAt", a.client_id),
           coalesce(nullif(c.name, ''), 'Aplicativo sem nome'),
           ARRAY(SELECT p.capability FROM identity.approved_client_capability p
                 WHERE p.owner_id = a.owner_id AND p.client_id = a.client_id
                 ORDER BY p.capability),
           consent."updatedAt"
    FROM identity.authorized_client a
    JOIN identity."oauthClient" c ON c."clientId" = a.client_id
    JOIN LATERAL (
      SELECT o."updatedAt" FROM identity."oauthConsent" o
      WHERE o."userId" = a.owner_id AND o."clientId" = a.client_id
      ORDER BY o."updatedAt" DESC LIMIT 1
    ) AS consent ON true
    WHERE a.owner_id = public.current_owner_id() AND a.revoked_at IS NULL
      AND coalesce(c.disabled, false) = false
  $$;
REVOKE ALL ON FUNCTION current_owner_export_apps() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION current_owner_export_apps() TO app_person;

ALTER TABLE account_exports
  ADD COLUMN file_total integer,
  ADD COLUMN file_snapshot_at timestamptz,
  ADD COLUMN file_timezone text,
  ADD COLUMN file_cursor integer NOT NULL DEFAULT 0 CHECK (file_cursor >= 0),
  ADD COLUMN file_fragment integer NOT NULL DEFAULT 0 CHECK (file_fragment >= 0),
  ADD COLUMN file_page integer NOT NULL DEFAULT 1 CHECK (file_page >= 1),
  ADD CONSTRAINT account_exports_file_snapshot
    CHECK ((file_total IS NULL AND file_snapshot_at IS NULL AND file_timezone IS NULL)
       OR (file_total IS NOT NULL AND file_snapshot_at IS NOT NULL AND file_timezone IS NOT NULL
           AND file_total >= file_cursor)) NOT VALID;

CREATE TABLE account_export_file_plan (
  owner_id uuid NOT NULL,
  export_id uuid NOT NULL,
  position integer NOT NULL CHECK (position > 0),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  metadata jsonb NOT NULL,
  PRIMARY KEY (owner_id, export_id, position),
  FOREIGN KEY (owner_id, export_id) REFERENCES account_exports (owner_id, id) ON DELETE CASCADE
);
ALTER TABLE account_export_file_plan ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_export_file_plan FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON account_export_file_plan TO app_person
  USING (owner_id = (SELECT current_owner_id())) WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, DELETE ON account_export_file_plan TO app_person;
