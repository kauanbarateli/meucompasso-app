-- Chaves e fila privada: não contêm titular, nome ou finalidade no endereço.
CREATE SCHEMA storage_private;
REVOKE ALL ON SCHEMA storage_private FROM PUBLIC;
CREATE TABLE storage_private.removal_queue (
  storage_key uuid PRIMARY KEY,
  remove_after timestamptz NOT NULL
);

CREATE TABLE stored_objects (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  purpose text NOT NULL,
  original_name text NOT NULL,
  current_version_id uuid,
  current_key uuid,
  current_status text NOT NULL DEFAULT 'ready' CHECK (current_status = 'ready'),
  current_sequence bigint,
  last_sequence bigint NOT NULL DEFAULT 0 CHECK (last_sequence >= 0),
  created_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, id),
  CHECK ((current_version_id IS NULL AND current_key IS NULL AND current_sequence IS NULL)
      OR (current_version_id IS NOT NULL AND current_key IS NOT NULL AND current_sequence IS NOT NULL))
);

CREATE TABLE stored_versions (
  owner_id uuid NOT NULL,
  id uuid NOT NULL,
  object_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  sequence bigint NOT NULL CHECK (sequence > 0),
  operation_id uuid NOT NULL,
  original_name text NOT NULL,
  arrival_key uuid NOT NULL,
  arrival_kind text NOT NULL DEFAULT 'arrival' CHECK (arrival_kind = 'arrival'),
  final_key uuid,
  final_kind text NOT NULL DEFAULT 'final' CHECK (final_kind = 'final'),
  declared_size bigint NOT NULL CHECK (declared_size > 0 AND declared_size <= 50000000),
  declared_sha256 bytea NOT NULL CHECK (octet_length(declared_sha256) = 32),
  stored_size bigint CHECK (stored_size > 0 AND stored_size <= 50000000),
  stored_sha256 bytea CHECK (octet_length(stored_sha256) = 32),
  media_type text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready')),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  finished_at timestamptz,
  PRIMARY KEY (owner_id, id),
  UNIQUE (owner_id, operation_id),
  UNIQUE (owner_id, object_id, sequence),
  UNIQUE (owner_id, object_id, id),
  UNIQUE (owner_id, object_id, id, final_key, status, sequence),
  FOREIGN KEY (owner_id, object_id) REFERENCES stored_objects (owner_id, id),
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '15 minutes'),
  CHECK ((status = 'pending' AND final_key IS NULL AND finished_at IS NULL)
      OR (status = 'ready' AND final_key IS NOT NULL AND stored_size IS NOT NULL
          AND stored_sha256 IS NOT NULL AND media_type IS NOT NULL AND finished_at IS NOT NULL))
);

-- Uma linha para cada chave gerada: chegada ou tentativa de publicação. Não se escolhe a chave.
CREATE TABLE stored_keys (
  owner_id uuid NOT NULL,
  object_id uuid NOT NULL,
  version_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  storage_key uuid NOT NULL DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('arrival', 'final')),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  cleanup_at timestamptz NOT NULL DEFAULT (statement_timestamp() + interval '24 hours'),
  CHECK (cleanup_at = created_at + interval '24 hours'),
  PRIMARY KEY (owner_id, storage_key),
  UNIQUE (storage_key),
  UNIQUE (owner_id, object_id, version_id, storage_key, kind),
  FOREIGN KEY (owner_id, object_id, version_id)
    REFERENCES stored_versions (owner_id, object_id, id) DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE stored_versions ADD CONSTRAINT stored_versions_arrival
  FOREIGN KEY (owner_id, object_id, id, arrival_key, arrival_kind)
  REFERENCES stored_keys (owner_id, object_id, version_id, storage_key, kind)
  DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE stored_versions ADD CONSTRAINT stored_versions_final
  FOREIGN KEY (owner_id, object_id, id, final_key, final_kind)
  REFERENCES stored_keys (owner_id, object_id, version_id, storage_key, kind);
ALTER TABLE stored_objects ADD CONSTRAINT stored_objects_current
  FOREIGN KEY (owner_id, id, current_version_id, current_key, current_status, current_sequence)
  REFERENCES stored_versions (owner_id, object_id, id, final_key, status, sequence);

ALTER TABLE stored_objects ENABLE ROW LEVEL SECURITY;
ALTER TABLE stored_objects FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON stored_objects TO app_person
  USING (owner_id = (SELECT current_owner_id())) WITH CHECK (owner_id = (SELECT current_owner_id()));
ALTER TABLE stored_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE stored_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON stored_versions TO app_person
  USING (owner_id = (SELECT current_owner_id())) WITH CHECK (owner_id = (SELECT current_owner_id()));
ALTER TABLE stored_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE stored_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON stored_keys TO app_person
  USING (owner_id = (SELECT current_owner_id())) WITH CHECK (owner_id = (SELECT current_owner_id()));

GRANT SELECT, DELETE ON stored_objects TO app_person;
GRANT INSERT (owner_id, id, purpose, original_name, created_at) ON stored_objects TO app_person;
GRANT UPDATE (version, original_name, current_version_id, current_key, current_sequence)
  ON stored_objects TO app_person;
GRANT SELECT, DELETE ON stored_versions TO app_person;
GRANT INSERT (owner_id, id, object_id, sequence, operation_id, original_name, arrival_key, declared_size,
              declared_sha256, created_at, expires_at) ON stored_versions TO app_person;
GRANT UPDATE (version, final_key, stored_size, stored_sha256, media_type, status, finished_at)
  ON stored_versions TO app_person;
GRANT SELECT, DELETE ON stored_keys TO app_person;
GRANT UPDATE (version) ON stored_keys TO app_person;
GRANT INSERT (owner_id, object_id, version_id, kind) ON stored_keys TO app_person;

CREATE FUNCTION storage_private.registrar_chave() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO storage_private.removal_queue (storage_key, remove_after)
    VALUES (NEW.storage_key, NEW.cleanup_at);
    RETURN NEW;
  END IF;
  INSERT INTO storage_private.removal_queue (storage_key, remove_after)
  VALUES (OLD.storage_key, greatest(OLD.cleanup_at, clock_timestamp()))
  ON CONFLICT (storage_key) DO UPDATE
    SET remove_after = greatest(storage_private.removal_queue.remove_after, excluded.remove_after);
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION storage_private.registrar_chave() FROM PUBLIC;
CREATE TRIGGER registrar_chave_de_arquivo AFTER INSERT OR DELETE ON stored_keys
  FOR EACH ROW EXECUTE FUNCTION storage_private.registrar_chave();

CREATE FUNCTION storage_private.avancar_sequencia() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.current_key IS DISTINCT FROM OLD.current_key AND NEW.current_key IS NOT NULL THEN
    PERFORM 1 FROM public.stored_keys k WHERE k.owner_id = NEW.owner_id AND k.object_id = NEW.id
      AND k.version_id = NEW.current_version_id AND k.storage_key = NEW.current_key AND k.kind = 'final'
      FOR KEY SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Chave de arquivo inválida.' USING ERRCODE = '23503';
    END IF;
    IF NEW.current_sequence <= OLD.last_sequence THEN
      RAISE EXCEPTION 'Versão anterior não pode ser publicada.' USING ERRCODE = '23514';
    END IF;
    NEW.last_sequence = NEW.current_sequence;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER avancar_sequencia_de_arquivo BEFORE UPDATE OF current_key ON stored_objects
  FOR EACH ROW EXECUTE FUNCTION storage_private.avancar_sequencia();

CREATE FUNCTION storage_private.publicar_versao() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.current_key IS NOT DISTINCT FROM OLD.current_key THEN RETURN NEW; END IF;
  IF NEW.current_key IS NOT NULL THEN
    IF NEW.current_sequence <= OLD.last_sequence THEN
      RAISE EXCEPTION 'Versão anterior não pode ser publicada.' USING ERRCODE = '23514';
    END IF;
    -- A remoção trava a linha de limpeza; sem reserva válida, não há publicação.
    DELETE FROM storage_private.removal_queue
      WHERE storage_key = NEW.current_key AND remove_after > statement_timestamp();
    IF NOT FOUND THEN RAISE EXCEPTION 'Reserva de arquivo indisponível.' USING ERRCODE = '23514'; END IF;
  END IF;
  IF OLD.current_key IS NOT NULL THEN
    INSERT INTO storage_private.removal_queue (storage_key, remove_after)
    VALUES (OLD.current_key, clock_timestamp() + interval '24 hours')
    ON CONFLICT (storage_key) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION storage_private.publicar_versao() FROM PUBLIC;
CREATE TRIGGER publicar_versao_de_arquivo AFTER UPDATE OF current_key ON stored_objects
  FOR EACH ROW EXECUTE FUNCTION storage_private.publicar_versao();

CREATE FUNCTION storage_private.versao_imutavel() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.final_key IS NOT NULL AND NEW.final_key IS DISTINCT FROM OLD.final_key THEN
    PERFORM 1 FROM public.stored_keys k WHERE k.owner_id = NEW.owner_id AND k.object_id = NEW.object_id
      AND k.version_id = NEW.id AND k.storage_key = NEW.final_key AND k.kind = 'final'
      FOR KEY SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Chave de arquivo inválida.' USING ERRCODE = '23503'; END IF;
  END IF;
  IF OLD.status = 'ready' AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'Versão publicada é imutável.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER versao_de_arquivo_imutavel BEFORE UPDATE ON stored_versions
  FOR EACH ROW EXECUTE FUNCTION storage_private.versao_imutavel();

-- A consulta é só uma indicação: MC21-01 deve reclamar e travar cada chave antes de apagar.
CREATE FUNCTION storage_private.chaves_vencidas(corte timestamptz)
  RETURNS TABLE (storage_key uuid, remove_after timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT q.storage_key, q.remove_after FROM storage_private.removal_queue q
    WHERE q.remove_after <= least(corte, statement_timestamp())
    ORDER BY q.remove_after, q.storage_key
  $$;
REVOKE ALL ON FUNCTION storage_private.chaves_vencidas(timestamptz) FROM PUBLIC;
GRANT USAGE ON SCHEMA storage_private TO app_worker;
GRANT EXECUTE ON FUNCTION storage_private.chaves_vencidas(timestamptz) TO app_worker;
