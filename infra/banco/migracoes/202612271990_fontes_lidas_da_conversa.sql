-- Mesmo uma transcrição não citada pode ter influenciado o texto da resposta.
ALTER TABLE assistant_conversations ADD COLUMN read_transcripts uuid[] NOT NULL DEFAULT '{}';
CREATE INDEX assistant_conversations_transcripts ON assistant_conversations USING gin (read_transcripts);

-- A retirada pelo Drive ou Timbro apaga o derivado na mesma transação da origem.
CREATE FUNCTION public.retirar_conversas_da_transcricao() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE conversas uuid[];
BEGIN
  IF current_user <> 'app_person' OR OLD.owner_id IS DISTINCT FROM public.current_owner_id() THEN
    RETURN NULL;
  END IF;
  SELECT array_agg(id) INTO conversas FROM public.assistant_conversations
   WHERE owner_id = OLD.owner_id AND OLD.id = ANY(read_transcripts);
  IF conversas IS NULL THEN RETURN NULL; END IF;
  UPDATE public.external_operations SET status = 'canceled', finished_at = clock_timestamp(),
    changed_at = clock_timestamp(), changed_channel = 'trabalho', version = version + 1
    WHERE owner_id = OLD.owner_id AND status = 'proposed' AND id IN (
      SELECT operation_id FROM public.assistant_proposals WHERE owner_id = OLD.owner_id
        AND conversation_id = ANY(conversas) AND state = 'pendente');
  DELETE FROM public.assistant_proposals p WHERE owner_id = OLD.owner_id
    AND conversation_id = ANY(conversas) AND state = 'pendente'
    AND (operation_id IS NULL OR EXISTS (SELECT 1 FROM public.external_operations o
      WHERE o.owner_id = p.owner_id AND o.id = p.operation_id AND o.status = 'canceled'));
  UPDATE public.assistant_proposals SET conversation_id = NULL, input = '{}'::jsonb,
    title = 'Ação de conversa retirada', dedupe_key = action
    WHERE owner_id = OLD.owner_id AND conversation_id = ANY(conversas);
  DELETE FROM public.assistant_conversations WHERE owner_id = OLD.owner_id AND id = ANY(conversas);
  RETURN NULL;
END $$;
CREATE TRIGGER retirar_conversas_da_transcricao AFTER DELETE ON drive_transcripts
  FOR EACH ROW EXECUTE FUNCTION public.retirar_conversas_da_transcricao();
