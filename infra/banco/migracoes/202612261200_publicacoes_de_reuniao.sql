CREATE TABLE meeting_publications (
  owner_id uuid NOT NULL REFERENCES accounts(owner_id),
  id uuid NOT NULL,
  session_id uuid NOT NULL,
  client_id text NOT NULL,
  mode text NOT NULL DEFAULT 'manual' CHECK (mode = 'manual'),
  notice_version text NOT NULL CHECK (char_length(notice_version) BETWEEN 1 AND 64),
  authorized_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  document_id uuid,
  digest bytea CHECK (octet_length(digest) = 32),
  PRIMARY KEY (owner_id, id),
  UNIQUE (owner_id, session_id),
  UNIQUE (owner_id, document_id),
  CHECK ((document_id IS NULL) = (digest IS NULL))
);
ALTER TABLE meeting_publications ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_publications FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON meeting_publications TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON meeting_publications TO app_person;

CREATE TABLE meeting_delivery_keys (
  owner_id uuid NOT NULL,
  client_id text NOT NULL,
  id uuid NOT NULL,
  publication_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version = 1),
  received_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, client_id, id),
  FOREIGN KEY (owner_id, publication_id) REFERENCES meeting_publications(owner_id, id)
);
ALTER TABLE meeting_delivery_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_delivery_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON meeting_delivery_keys TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, DELETE ON meeting_delivery_keys TO app_person;

CREATE TABLE drive_transcripts (
  owner_id uuid NOT NULL,
  id uuid NOT NULL,
  content jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version = 1),
  stored_size integer NOT NULL CHECK (stored_size > 0),
  PRIMARY KEY (owner_id, id),
  FOREIGN KEY (owner_id, id) REFERENCES drive_entries(owner_id, id)
);
ALTER TABLE drive_transcripts ENABLE ROW LEVEL SECURITY;
ALTER TABLE drive_transcripts FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON drive_transcripts TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, DELETE ON drive_transcripts TO app_person;


-- O gatilho remove o trabalho pendente junto da cópia, sob o titular da transação.
CREATE FUNCTION public.remover_indexacao_da_transcricao() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  DELETE FROM public.jobs
  WHERE owner_id = OLD.owner_id AND owner_id = public.current_owner_id()
    AND kind = 'reunioes' AND entity_type = 'transcricao' AND entity_id = OLD.id
    AND status = 'pending';
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.remover_indexacao_da_transcricao() FROM PUBLIC;

CREATE TRIGGER remover_indexacao_da_transcricao
  AFTER DELETE ON drive_transcripts
  FOR EACH ROW EXECUTE FUNCTION public.remover_indexacao_da_transcricao();
