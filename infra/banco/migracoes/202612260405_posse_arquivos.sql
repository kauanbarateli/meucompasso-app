-- A versão pode ser conferida por uma só posse, que termina em dois minutos.
ALTER TABLE stored_versions ADD COLUMN checking_token uuid;
ALTER TABLE stored_versions ADD COLUMN checking_until timestamptz;
ALTER TABLE stored_versions DROP CONSTRAINT stored_versions_status_check;
ALTER TABLE stored_versions DROP CONSTRAINT stored_versions_check1;
ALTER TABLE stored_versions ADD CONSTRAINT stored_versions_status_v2
  CHECK (status IN ('pending', 'checking', 'ready', 'superseded', 'invalid')) NOT VALID;
ALTER TABLE stored_versions ADD CONSTRAINT stored_versions_content_v2 CHECK (
  (status IN ('pending', 'checking') AND final_key IS NULL AND finished_at IS NULL)
  OR (status = 'ready' AND final_key IS NOT NULL AND stored_size IS NOT NULL
      AND stored_sha256 IS NOT NULL AND media_type IS NOT NULL AND finished_at IS NOT NULL)
  OR (status IN ('superseded', 'invalid') AND final_key IS NULL AND finished_at IS NOT NULL)
) NOT VALID;
ALTER TABLE stored_versions ADD CONSTRAINT stored_versions_checking_v2 CHECK (
  (status = 'checking' AND checking_token IS NOT NULL AND checking_until IS NOT NULL)
  OR (status <> 'checking' AND checking_token IS NULL AND checking_until IS NULL)
) NOT VALID;
GRANT UPDATE (checking_token, checking_until) ON stored_versions TO app_person;

-- Dados antigos sem a coluna usam o prazo de remoção como limite conservador.
ALTER TABLE stored_keys ADD COLUMN not_before timestamptz;
ALTER TABLE storage_private.removal_queue ADD COLUMN not_before timestamptz;

CREATE FUNCTION storage_private.prazo_da_chave() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE prazo timestamptz;
BEGIN
  IF NEW.kind = 'arrival' THEN
    NEW.not_before := NEW.created_at + interval '17 minutes';
  ELSE
    SELECT greatest(v.expires_at + interval '2 minutes', v.checking_until) INTO prazo
    FROM public.stored_versions v
    WHERE v.owner_id = NEW.owner_id AND v.object_id = NEW.object_id AND v.id = NEW.version_id;
    NEW.not_before := coalesce(prazo, NEW.created_at + interval '17 minutes');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER prazo_da_chave_de_arquivo BEFORE INSERT ON stored_keys
  FOR EACH ROW EXECUTE FUNCTION storage_private.prazo_da_chave();

CREATE OR REPLACE FUNCTION storage_private.registrar_chave() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO storage_private.removal_queue (storage_key, remove_after, not_before)
    VALUES (NEW.storage_key, NEW.cleanup_at, coalesce(NEW.not_before, NEW.cleanup_at));
    RETURN NEW;
  END IF;
  INSERT INTO storage_private.removal_queue (storage_key, remove_after, not_before)
  VALUES (OLD.storage_key, greatest(OLD.cleanup_at, clock_timestamp()), coalesce(OLD.not_before, OLD.cleanup_at))
  ON CONFLICT (storage_key) DO UPDATE SET
    remove_after = greatest(storage_private.removal_queue.remove_after, excluded.remove_after),
    not_before = greatest(coalesce(storage_private.removal_queue.not_before, storage_private.removal_queue.remove_after), excluded.not_before);
  RETURN OLD;
END $$;

CREATE FUNCTION storage_private.reservar_chegada() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status = 'checking' AND NEW.checking_token IS DISTINCT FROM OLD.checking_token THEN
    UPDATE storage_private.removal_queue
    SET not_before = greatest(coalesce(not_before, remove_after), NEW.expires_at + interval '2 minutes', NEW.checking_until)
    WHERE storage_key = NEW.arrival_key AND remove_after > statement_timestamp();
    IF NOT FOUND THEN RAISE EXCEPTION 'Reserva de arquivo indisponível.' USING ERRCODE = '23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION storage_private.reservar_chegada() FROM PUBLIC;
CREATE TRIGGER reservar_chegada_de_arquivo AFTER UPDATE OF checking_token ON stored_versions
  FOR EACH ROW EXECUTE FUNCTION storage_private.reservar_chegada();

-- A chegada foi gerada pelo banco; a versão não escolhe seu próprio relógio.
CREATE FUNCTION storage_private.inicializar_versao() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE criada timestamptz;
BEGIN
  SELECT k.created_at INTO criada FROM public.stored_keys k
  WHERE k.owner_id = NEW.owner_id AND k.object_id = NEW.object_id AND k.version_id = NEW.id
    AND k.storage_key = NEW.arrival_key AND k.kind = 'arrival' FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Chave de arquivo inválida.' USING ERRCODE = '23503'; END IF;
  NEW.created_at := criada;
  NEW.expires_at := criada + interval '15 minutes';
  RETURN NEW;
END $$;
CREATE TRIGGER inicializar_versao_de_arquivo BEFORE INSERT ON stored_versions
  FOR EACH ROW EXECUTE FUNCTION storage_private.inicializar_versao();

CREATE OR REPLACE FUNCTION storage_private.versao_imutavel() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status = 'checking' AND NEW.checking_token IS DISTINCT FROM OLD.checking_token THEN
    PERFORM 1 FROM public.stored_keys k WHERE k.owner_id = NEW.owner_id AND k.object_id = NEW.object_id
      AND k.version_id = NEW.id AND k.storage_key = NEW.arrival_key AND k.kind = 'arrival' FOR KEY SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Chave de arquivo inválida.' USING ERRCODE = '23503'; END IF;
  END IF;
  IF NEW.final_key IS NOT NULL AND NEW.final_key IS DISTINCT FROM OLD.final_key THEN
    PERFORM 1 FROM public.stored_keys k WHERE k.owner_id = NEW.owner_id AND k.object_id = NEW.object_id
      AND k.version_id = NEW.id AND k.storage_key = NEW.final_key AND k.kind = 'final' FOR KEY SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Chave de arquivo inválida.' USING ERRCODE = '23503'; END IF;
  END IF;
  IF OLD.status IN ('ready', 'superseded', 'invalid') AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'Versão concluída é imutável.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION storage_private.chaves_vencidas(corte timestamptz)
  RETURNS TABLE (storage_key uuid, remove_after timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT q.storage_key, q.remove_after FROM storage_private.removal_queue q
    WHERE greatest(q.remove_after, coalesce(q.not_before, q.remove_after)) <= least(corte, statement_timestamp())
    ORDER BY q.remove_after, q.storage_key
  $$;
CREATE FUNCTION storage_private.chaves_vencidas_com_prazo(corte timestamptz)
  RETURNS TABLE (storage_key uuid, remove_after timestamptz, not_before timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT q.storage_key, q.remove_after, coalesce(q.not_before, q.remove_after)
    FROM storage_private.removal_queue q
    WHERE greatest(q.remove_after, coalesce(q.not_before, q.remove_after)) <= least(corte, statement_timestamp())
    ORDER BY q.remove_after, q.storage_key
  $$;
REVOKE ALL ON FUNCTION storage_private.chaves_vencidas_com_prazo(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION storage_private.chaves_vencidas_com_prazo(timestamptz) TO app_worker;
