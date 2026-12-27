-- O que sai em cascata também entra no diário da conta (ADR 0070).
--
-- Ameaça: a cópia que acompanha o diário continua mostrando a regra de calendário, o vínculo ou o
-- resumo que o banco já apagou junto do pai.
-- Motivo: o diário é escrito por quem apaga, e quem apaga a transcrição ou o calendário é outro
-- módulo, que não conhece estas tabelas. No banco, todo caminho anota, na mesma transação.
-- Limite: só a saída em cascata. Apagar a filha direto não anota; hoje só a exclusão da conta faz
-- isso, e nela o diário sai junto. Quem apaga o pai sem ter travado o contador antes pode colidir
-- com um comando na mesma filha, e o banco desfaz um dos dois.
CREATE FUNCTION public.anotar_saida_em_cascata() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  numero bigint;
BEGIN
  INSERT INTO public.change_counters AS contador (owner_id, last_change) VALUES (OLD.owner_id, 1)
  ON CONFLICT (owner_id) DO UPDATE SET last_change = contador.last_change + 1
  RETURNING last_change INTO numero;
  INSERT INTO public.change_log
    (owner_id, change_number, entity_type, entity_id, entity_version, operation_id, changed_at)
  VALUES (OLD.owner_id, numero, TG_ARGV[0], (to_jsonb(OLD) ->> TG_ARGV[1])::uuid, OLD.version,
          gen_random_uuid(), now());
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.anotar_saida_em_cascata() FROM PUBLIC;

-- Os argumentos são o tipo do registro no diário e a coluna que o identifica.
CREATE TRIGGER saida_no_diario AFTER DELETE ON meeting_calendar_rules
  FOR EACH ROW WHEN (pg_trigger_depth() > 0)
  EXECUTE FUNCTION public.anotar_saida_em_cascata('regraDeTranscricaoPorCalendario', 'id');
CREATE TRIGGER saida_no_diario AFTER DELETE ON meeting_event_links
  FOR EACH ROW WHEN (pg_trigger_depth() > 0)
  EXECUTE FUNCTION public.anotar_saida_em_cascata('vinculoDeTranscricao', 'document_id');
CREATE TRIGGER saida_no_diario AFTER DELETE ON meeting_summary_state
  FOR EACH ROW WHEN (pg_trigger_depth() > 0)
  EXECUTE FUNCTION public.anotar_saida_em_cascata('resumoDaReuniao', 'id');
