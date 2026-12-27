-- O marcador da retirada: por conta e sessão, sem título nem texto (ADR 0120).
CREATE TABLE meeting_withdrawals (
  owner_id uuid NOT NULL REFERENCES accounts(owner_id),
  session_id uuid NOT NULL,
  withdrawn_at timestamptz NOT NULL,
  -- Vazio até a cópia do marcador fora do banco estar guardada.
  recorded_at timestamptz,
  PRIMARY KEY (owner_id, session_id)
);
ALTER TABLE meeting_withdrawals ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_withdrawals FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON meeting_withdrawals TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON meeting_withdrawals TO app_person;

ALTER TABLE meeting_publications ADD COLUMN withdrawn_at timestamptz;
ALTER TABLE meeting_publications ADD COLUMN after_withdrawal boolean NOT NULL DEFAULT false;
-- Enviar de novo recomeça a contagem: a publicação retirada não ocupa revisão.
DROP INDEX meeting_publications_received_revision;
CREATE UNIQUE INDEX meeting_publications_received_revision
  ON meeting_publications (owner_id, session_id, version)
  WHERE document_id IS NOT NULL AND withdrawn_at IS NULL;

-- O que já foi apagado de vez antes desta migração também não volta.
UPDATE meeting_publications AS publicacao SET withdrawn_at = now()
 WHERE document_id IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM drive_transcripts t
    WHERE t.owner_id = publicacao.owner_id AND t.id = publicacao.document_id);
INSERT INTO meeting_withdrawals (owner_id, session_id, withdrawn_at)
  SELECT DISTINCT owner_id, session_id, now() FROM meeting_publications
   WHERE withdrawn_at IS NOT NULL;

-- Apagar de vez pelo Drive (esvaziar a lixeira ou o prazo dela) é retirar a reunião. Só o
-- papel da pessoa passa por aqui: a exclusão da conta apaga tudo, e a restauração reaplica o
-- marcador por conta própria.
CREATE FUNCTION public.retirar_reuniao_apagada() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  sessao uuid;
BEGIN
  IF current_user <> 'app_person' OR OLD.owner_id IS DISTINCT FROM public.current_owner_id() THEN
    RETURN NULL;
  END IF;
  SELECT session_id INTO sessao FROM public.meeting_publications
   WHERE owner_id = OLD.owner_id AND document_id = OLD.id AND withdrawn_at IS NULL LIMIT 1;
  IF sessao IS NULL THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.meeting_withdrawals AS marcador (owner_id, session_id, withdrawn_at)
  VALUES (OLD.owner_id, sessao, now())
  ON CONFLICT (owner_id, session_id)
    DO UPDATE SET withdrawn_at = excluded.withdrawn_at, recorded_at = NULL;
  UPDATE public.meeting_publications SET withdrawn_at = now()
   WHERE owner_id = OLD.owner_id AND session_id = sessao AND withdrawn_at IS NULL;
  INSERT INTO public.jobs (owner_id, id, kind, entity_type, entity_id, created_at)
  VALUES (OLD.owner_id, gen_random_uuid(), 'reunioes', 'retirada', sessao, now());
  RETURN NULL;
END $$;

CREATE TRIGGER retirar_reuniao_apagada
  AFTER DELETE ON drive_transcripts
  FOR EACH ROW EXECUTE FUNCTION public.retirar_reuniao_apagada();
