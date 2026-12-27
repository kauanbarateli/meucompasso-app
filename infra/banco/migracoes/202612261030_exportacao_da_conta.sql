CREATE TABLE account_exports (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id) ON DELETE CASCADE,
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  status text NOT NULL DEFAULT 'preparing' CHECK (status IN ('preparing', 'ready', 'expired', 'failed')),
  requested_at timestamptz NOT NULL,
  source_plan text[] NOT NULL,
  work_id uuid,
  expires_at timestamptz,
  next_source integer NOT NULL DEFAULT 0 CHECK (next_source >= 0),
  last_source integer NOT NULL DEFAULT -1,
  last_fragment integer NOT NULL DEFAULT 0,
  last_part integer NOT NULL DEFAULT 0,
  PRIMARY KEY (owner_id, id),
  CHECK (status <> 'ready' OR expires_at IS NOT NULL)
);
CREATE UNIQUE INDEX account_exports_active ON account_exports (owner_id)
  WHERE status IN ('preparing', 'ready');

CREATE TABLE account_export_files (
  owner_id uuid NOT NULL,
  export_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  attempt_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('fragment', 'part')),
  source integer NOT NULL,
  position integer NOT NULL CHECK (position > 0),
  size integer NOT NULL CHECK (size > 0 AND size <= 50000000),
  confirmed boolean NOT NULL DEFAULT false,
  remove_not_before timestamptz NOT NULL DEFAULT (statement_timestamp() + interval '18 minutes'),
  PRIMARY KEY (owner_id, id),
  UNIQUE (id),
  FOREIGN KEY (owner_id, export_id) REFERENCES account_exports (owner_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX account_export_files_confirmed
  ON account_export_files (owner_id, export_id, kind, source, position) WHERE confirmed;
CREATE INDEX account_export_files_by_export ON account_export_files (owner_id, export_id);

ALTER TABLE account_exports ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_exports FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON account_exports TO app_person
  USING (owner_id = (SELECT current_owner_id())) WITH CHECK (owner_id = (SELECT current_owner_id()));
ALTER TABLE account_export_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_export_files FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON account_export_files TO app_person
  USING (owner_id = (SELECT current_owner_id())) WITH CHECK (owner_id = (SELECT current_owner_id()));

GRANT SELECT, INSERT, UPDATE ON account_exports TO app_person;
GRANT SELECT, INSERT, UPDATE, DELETE ON account_export_files TO app_person;

-- Se a conta sair antes do trabalho de vencimento, a guarda privada conserva a chave exata.
CREATE FUNCTION storage_private.registrar_remocao_de_exportacao() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO storage_private.removal_queue (storage_key, remove_after, not_before)
    VALUES (OLD.id, statement_timestamp(), OLD.remove_not_before)
  ON CONFLICT (storage_key) DO UPDATE
    SET remove_after = greatest(storage_private.removal_queue.remove_after, excluded.remove_after),
        not_before = greatest(storage_private.removal_queue.not_before, excluded.not_before);
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION storage_private.registrar_remocao_de_exportacao() FROM PUBLIC;
CREATE TRIGGER apagar_chave_de_exportacao AFTER DELETE ON account_export_files
  FOR EACH ROW EXECUTE FUNCTION storage_private.registrar_remocao_de_exportacao();
