-- A finalidade comum segue as mesmas barreiras e a mesma remoção do Drive.
CREATE OR REPLACE FUNCTION storage_private.conferir_entrada_do_drive() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.purpose IN ('drive_pdf', 'drive_imagem', 'drive_comum') AND NEW.current_key IS NOT NULL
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

CREATE OR REPLACE FUNCTION storage_private.agendar_chave_do_drive() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.stored_objects o WHERE o.owner_id = NEW.owner_id
      AND o.id = NEW.object_id AND o.purpose IN ('drive_pdf', 'drive_imagem', 'drive_comum')
  ) THEN
    INSERT INTO public.jobs (owner_id, id, kind, entity_type, entity_id, created_at, run_at)
    VALUES (NEW.owner_id, gen_random_uuid(), 'arquivos', 'chave',
      NEW.storage_key, statement_timestamp(),
      greatest(NEW.cleanup_at, NEW.not_before, statement_timestamp()));
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION storage_private.agendar_chave_substituida() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.current_key IS NOT NULL AND NEW.current_key IS NOT NULL
    AND NEW.current_key IS DISTINCT FROM OLD.current_key
    AND NEW.purpose IN ('drive_pdf', 'drive_imagem', 'drive_comum')
  THEN
    INSERT INTO public.jobs (owner_id, id, kind, entity_type, entity_id, created_at, run_at)
    VALUES (NEW.owner_id, gen_random_uuid(), 'arquivos', 'chave',
      OLD.current_key, statement_timestamp(), statement_timestamp() + interval '24 hours');
  END IF;
  RETURN NULL;
END $$;

-- A cópia escolhida pela pessoa. Os identificadores do arquivo, da versão e da operação final
-- nascem com o pedido: os trabalhos só observam, e o recibo da finalização é a verdade
-- (ADR 0116). Sem chave estrangeira para a conexão, porque revogar a conta preserva a cópia.
CREATE TABLE drive_copies (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  connection_id uuid NOT NULL,
  item_id uuid NOT NULL,
  generation integer NOT NULL,
  source_version text NOT NULL CHECK (source_version ~ '^[0-9]{1,30}$'),
  format text NOT NULL CHECK (format IN ('pdf', 'editavel', 'original')),
  parent_id uuid,
  name text CHECK (name IS NULL OR length(name) BETWEEN 1 AND 255),
  object_id uuid NOT NULL,
  version_id uuid NOT NULL,
  final_operation_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'copiando' CHECK (status IN ('copiando', 'pronta', 'falhou')),
  reason text CHECK (reason IS NULL OR reason ~ '^[a-z_]{1,40}$'),
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id),
  UNIQUE (owner_id, object_id),
  CHECK ((status = 'falhou') = (reason IS NOT NULL))
);
CREATE INDEX drive_copies_recentes_idx ON drive_copies (owner_id, created_at DESC);
ALTER TABLE drive_copies ENABLE ROW LEVEL SECURITY;
ALTER TABLE drive_copies FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON drive_copies TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON drive_copies TO app_person;

-- Os bytes chegam antes de existir a versão que os descreve: o tamanho e o resumo só se sabem
-- depois de baixar.
-- Ameaça: o processo cair no meio e deixar bytes da pessoa guardados sem registro nenhum, ou o
-- papel da pessoa escolher uma chave e alcançar os bytes de outra.
-- Motivo: a chave é sorteada aqui e entra na fila de remoção antes do primeiro byte; depois, só
-- ela pode virar a chegada da versão.
-- Limite: as duas funções só alcançam chave do próprio titular da transação.
CREATE FUNCTION storage_private.reservar_chegada_da_copia() RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE chave uuid := gen_random_uuid();
BEGIN
  IF public.current_owner_id() IS NULL THEN
    RAISE EXCEPTION 'Reserva de arquivo indisponível.' USING ERRCODE = '23514';
  END IF;
  INSERT INTO storage_private.removal_queue (storage_key, remove_after, not_before)
  VALUES (chave, statement_timestamp() + interval '24 hours',
    statement_timestamp() + interval '17 minutes');
  RETURN chave;
END $$;

-- A reserva sai da fila e volta pelo registro comum da chave, na mesma transação. Falso: a
-- limpeza já a tomou, o prazo venceu ou a chave não é uma reserva, e os bytes não valem.
CREATE FUNCTION storage_private.assumir_chegada_da_copia(chave uuid, objeto uuid, versao uuid)
  RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE titular uuid := public.current_owner_id();
BEGIN
  IF EXISTS (SELECT 1 FROM public.stored_keys k WHERE k.storage_key = chave) THEN
    RETURN false;
  END IF;
  DELETE FROM storage_private.removal_queue
    WHERE owner_id = titular AND storage_key = chave
      AND claimed_at IS NULL AND remove_after > statement_timestamp();
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.stored_keys (owner_id, object_id, version_id, storage_key, kind)
  VALUES (titular, objeto, versao, chave, 'arrival');
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION storage_private.reservar_chegada_da_copia() FROM PUBLIC;
REVOKE ALL ON FUNCTION storage_private.assumir_chegada_da_copia(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION storage_private.reservar_chegada_da_copia() TO app_person;
GRANT EXECUTE ON FUNCTION storage_private.assumir_chegada_da_copia(uuid, uuid, uuid) TO app_person;
