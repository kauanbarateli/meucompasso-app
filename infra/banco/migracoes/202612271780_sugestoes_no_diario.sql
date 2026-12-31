-- A procura de tarefas e a decisão sobre cada sugestão saem em cascata com a transcrição, por
-- retirada ou exclusão, e também precisam entrar no diário da conta (ADR 0070 e ADR 0128).
--
-- Ameaça: a cópia que acompanha o diário continua mostrando a decisão que o banco já apagou.
-- Mesma função e mesmo limite da anotação das outras filhas (202612271720).
CREATE TRIGGER saida_no_diario AFTER DELETE ON meeting_suggestion_state
  FOR EACH ROW WHEN (pg_trigger_depth() > 0)
  EXECUTE FUNCTION public.anotar_saida_em_cascata('procuraDeTarefas', 'id');
CREATE TRIGGER saida_no_diario AFTER DELETE ON meeting_suggestion_decisions
  FOR EACH ROW WHEN (pg_trigger_depth() > 0)
  EXECUTE FUNCTION public.anotar_saida_em_cascata('sugestaoDeTarefa', 'id');
