CREATE TABLE drive_entries (
  owner_id uuid NOT NULL REFERENCES accounts(owner_id),
  id uuid NOT NULL,
  parent_id uuid,
  object_id uuid,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 255),
  origin text CHECK (origin IS NULL OR length(origin) BETWEEN 1 AND 40),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  modified_at timestamptz NOT NULL,
  channel text NOT NULL,
  trash_id uuid,
  deleted_at timestamptz,
  PRIMARY KEY (owner_id, id),
  FOREIGN KEY (owner_id, parent_id) REFERENCES drive_entries(owner_id, id),
  FOREIGN KEY (owner_id, object_id) REFERENCES stored_objects(owner_id, id),
  CHECK (parent_id IS DISTINCT FROM id),
  CHECK ((object_id IS NULL AND origin IS NULL) OR (object_id IS NOT NULL AND object_id = id AND origin IS NOT NULL)),
  CHECK ((trash_id IS NULL) = (deleted_at IS NULL))
);

CREATE INDEX drive_entries_parent_idx ON drive_entries(owner_id, parent_id);
ALTER TABLE drive_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE drive_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON drive_entries TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON drive_entries TO app_person;

-- Uma reserva que não chegou a entrar no Drive não pode publicar bytes definitivos.
CREATE FUNCTION storage_private.conferir_entrada_do_drive() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.purpose IN ('drive_pdf', 'drive_imagem') AND NEW.current_key IS NOT NULL
    AND NEW.current_key IS DISTINCT FROM OLD.current_key
    AND NOT EXISTS (
      SELECT 1 FROM public.drive_entries e
      WHERE e.owner_id = NEW.owner_id AND e.object_id = NEW.id AND e.trash_id IS NULL
    )
  THEN
    RAISE EXCEPTION 'Entrada indisponível.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER conferir_entrada_do_drive
  BEFORE UPDATE OF current_key ON stored_objects FOR EACH ROW
  EXECUTE FUNCTION storage_private.conferir_entrada_do_drive();

CREATE INDEX removal_queue_prazo_idx ON storage_private.removal_queue
  ((greatest(remove_after, coalesce(not_before, remove_after))), storage_key);

-- A mesma ordenação do índice dá prioridade à chave que já está liberada há mais tempo.
CREATE OR REPLACE FUNCTION storage_private.chaves_vencidas_com_prazo(corte timestamptz)
  RETURNS TABLE (storage_key uuid, remove_after timestamptz, not_before timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT q.storage_key, q.remove_after, coalesce(q.not_before, q.remove_after)
    FROM storage_private.removal_queue q
    WHERE greatest(q.remove_after, coalesce(q.not_before, q.remove_after)) <= least(corte, statement_timestamp())
    ORDER BY greatest(q.remove_after, coalesce(q.not_before, q.remove_after)), q.storage_key
  $$;

ALTER TABLE stored_keys ADD COLUMN removed_at timestamptz;
ALTER TABLE storage_private.removal_queue ADD COLUMN owner_id uuid;
ALTER TABLE storage_private.removal_queue ADD COLUMN claimed_at timestamptz;
ALTER TABLE storage_private.removal_queue ADD COLUMN retry_at timestamptz;
ALTER TABLE storage_private.removal_queue ADD COLUMN removal_attempts integer NOT NULL DEFAULT 0;

UPDATE storage_private.removal_queue q SET owner_id = k.owner_id
  FROM public.stored_keys k WHERE k.storage_key = q.storage_key;

CREATE INDEX removal_queue_titular_idx ON storage_private.removal_queue (owner_id)
  WHERE owner_id IS NOT NULL;

CREATE INDEX removal_queue_sem_titular_idx ON storage_private.removal_queue
  ((greatest(remove_after, not_before, retry_at)), storage_key)
  WHERE owner_id IS NULL;

CREATE FUNCTION storage_private.desvincular_chaves_da_conta() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE storage_private.removal_queue SET owner_id = NULL, claimed_at = NULL
    WHERE owner_id = OLD.owner_id;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION storage_private.desvincular_chaves_da_conta() FROM PUBLIC;
CREATE TRIGGER desvincular_chaves_da_conta AFTER DELETE ON accounts
  FOR EACH ROW EXECUTE FUNCTION storage_private.desvincular_chaves_da_conta();

-- Sem conta não há comando da pessoa. A fila toma somente uma chave opaca por vez.
CREATE FUNCTION storage_private.reclamar_remocao_sem_titular()
  RETURNS TABLE (storage_key uuid, posse text)
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
    WITH candidata AS (
      SELECT q.storage_key FROM storage_private.removal_queue q
      WHERE q.owner_id IS NULL
        AND greatest(q.remove_after, q.not_before, q.retry_at) <= statement_timestamp()
        AND (q.claimed_at IS NULL OR q.claimed_at <= statement_timestamp() - interval '5 minutes')
        AND NOT EXISTS (SELECT 1 FROM public.stored_keys k WHERE k.storage_key = q.storage_key)
      ORDER BY greatest(q.remove_after, q.not_before, q.retry_at), q.storage_key
      LIMIT 1 FOR UPDATE OF q SKIP LOCKED
    )
    UPDATE storage_private.removal_queue q SET claimed_at = clock_timestamp()
    FROM candidata WHERE q.storage_key = candidata.storage_key
    RETURNING q.storage_key, q.claimed_at::text
  $$;

CREATE FUNCTION storage_private.confirmar_remocao_sem_titular(chave uuid, tomada timestamptz)
  RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
    DELETE FROM storage_private.removal_queue q
    WHERE q.storage_key = chave AND q.owner_id IS NULL AND q.claimed_at = tomada
  $$;

CREATE FUNCTION storage_private.adiar_remocao_sem_titular(chave uuid, tomada timestamptz)
  RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
    UPDATE storage_private.removal_queue q
    SET claimed_at = NULL,
        retry_at = clock_timestamp() + make_interval(mins => least(60, 1 << least(q.removal_attempts, 6))),
        removal_attempts = q.removal_attempts + 1
    WHERE q.storage_key = chave AND q.owner_id IS NULL AND q.claimed_at = tomada
  $$;

REVOKE ALL ON FUNCTION storage_private.reclamar_remocao_sem_titular() FROM PUBLIC;
REVOKE ALL ON FUNCTION storage_private.confirmar_remocao_sem_titular(uuid, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION storage_private.adiar_remocao_sem_titular(uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION storage_private.reclamar_remocao_sem_titular() TO app_worker;
GRANT EXECUTE ON FUNCTION storage_private.confirmar_remocao_sem_titular(uuid, timestamptz) TO app_worker;
GRANT EXECUTE ON FUNCTION storage_private.adiar_remocao_sem_titular(uuid, timestamptz) TO app_worker;


CREATE FUNCTION storage_private.marcar_titular_da_remocao() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  NEW.owner_id := public.current_owner_id();
  RETURN NEW;
END $$;
CREATE TRIGGER marcar_titular_da_remocao BEFORE INSERT ON storage_private.removal_queue
  FOR EACH ROW EXECUTE FUNCTION storage_private.marcar_titular_da_remocao();

-- O executor chama como a pessoa. A trava é a mesma que ordena os comandos e a publicação.
CREATE FUNCTION storage_private.reclamar_remocao(chave uuid) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE titular uuid := public.current_owner_id();
DECLARE candidata storage_private.removal_queue%ROWTYPE;
BEGIN
  IF titular IS NULL THEN RETURN 'dispensada'; END IF;
  INSERT INTO public.change_counters (owner_id) VALUES (titular)
    ON CONFLICT (owner_id) DO UPDATE SET last_change = public.change_counters.last_change;
  SELECT * INTO candidata FROM storage_private.removal_queue
    WHERE owner_id = titular AND storage_key = chave FOR UPDATE;
  IF NOT FOUND THEN RETURN 'dispensada'; END IF;

  IF EXISTS (
    SELECT 1 FROM public.stored_objects o WHERE o.owner_id = titular AND o.current_key = chave
  ) THEN
    RETURN 'dispensada';
  END IF;

  IF greatest(candidata.remove_after, coalesce(candidata.not_before, candidata.remove_after)) > clock_timestamp()
    OR EXISTS (
      SELECT 1 FROM public.stored_keys k
      JOIN public.stored_versions v ON v.owner_id = k.owner_id AND v.id = k.version_id
      WHERE k.owner_id = titular AND k.storage_key = chave
        AND (v.status = 'pending' AND v.expires_at > clock_timestamp()
          OR v.status = 'checking' AND v.checking_until > clock_timestamp())
    )
  THEN
    RETURN 'aguardar';
  END IF;

  -- A data vencida já impede nova conferência ou publicação no FN-05.
  UPDATE storage_private.removal_queue
    SET claimed_at = coalesce(claimed_at, clock_timestamp())
    WHERE owner_id = titular AND storage_key = chave;
  RETURN 'reclamada';
END $$;

CREATE FUNCTION storage_private.confirmar_remocao(chave uuid) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE titular uuid := public.current_owner_id();
BEGIN
  IF titular IS NULL THEN RETURN; END IF;
  INSERT INTO public.change_counters (owner_id) VALUES (titular)
    ON CONFLICT (owner_id) DO UPDATE SET last_change = public.change_counters.last_change;
  DELETE FROM storage_private.removal_queue
    WHERE owner_id = titular AND storage_key = chave AND claimed_at IS NOT NULL;
  IF FOUND THEN
    UPDATE public.stored_keys SET removed_at = clock_timestamp()
      WHERE owner_id = titular AND storage_key = chave AND removed_at IS NULL;
  END IF;
END $$;

REVOKE ALL ON FUNCTION storage_private.reclamar_remocao(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION storage_private.confirmar_remocao(uuid) FROM PUBLIC;
GRANT USAGE ON SCHEMA storage_private TO app_person;
GRANT EXECUTE ON FUNCTION storage_private.reclamar_remocao(uuid) TO app_person;
GRANT EXECUTE ON FUNCTION storage_private.confirmar_remocao(uuid) TO app_person;

CREATE FUNCTION storage_private.agendar_chave_do_drive() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.stored_objects o WHERE o.owner_id = NEW.owner_id
      AND o.id = NEW.object_id AND o.purpose IN ('drive_pdf', 'drive_imagem')
  ) THEN
    INSERT INTO public.jobs (owner_id, id, kind, entity_type, entity_id, created_at, run_at)
    VALUES (NEW.owner_id, gen_random_uuid(), 'arquivos', 'chave',
      NEW.storage_key, statement_timestamp(),
      greatest(NEW.cleanup_at, NEW.not_before, statement_timestamp()));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER agendar_chave_do_drive AFTER INSERT ON stored_keys
  FOR EACH ROW EXECUTE FUNCTION storage_private.agendar_chave_do_drive();

CREATE FUNCTION storage_private.agendar_chave_substituida() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.current_key IS NOT NULL AND NEW.current_key IS NOT NULL
    AND NEW.current_key IS DISTINCT FROM OLD.current_key
    AND NEW.purpose IN ('drive_pdf', 'drive_imagem')
  THEN
    INSERT INTO public.jobs (owner_id, id, kind, entity_type, entity_id, created_at, run_at)
    VALUES (NEW.owner_id, gen_random_uuid(), 'arquivos', 'chave',
      OLD.current_key, statement_timestamp(), statement_timestamp() + interval '24 hours');
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER agendar_chave_substituida AFTER UPDATE OF current_key ON stored_objects
  FOR EACH ROW EXECUTE FUNCTION storage_private.agendar_chave_substituida();
