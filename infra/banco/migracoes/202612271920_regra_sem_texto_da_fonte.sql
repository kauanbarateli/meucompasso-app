-- O histórico da regra não guarda texto da reunião: o título é lido na hora (ADR 0126). A coluna
-- fica vazia, e o item passa a guardar a versão com que a tarefa nasceu, para desfazer mesmo
-- depois de a reunião ser retirada.
ALTER TABLE public.personal_rule_items ALTER COLUMN title DROP NOT NULL;
ALTER TABLE public.personal_rule_items ADD COLUMN record_version integer;
UPDATE public.personal_rule_items SET title = NULL;

-- O que foi enviado à IA na procura: identificadores e impressões das falas, sem texto. Uma
-- revisão que não mexe nelas não paga outra análise.
ALTER TABLE public.meeting_suggestion_state ADD COLUMN sent_utterances jsonb;
ALTER TABLE public.meeting_suggestion_state ADD COLUMN sent_all boolean NOT NULL DEFAULT true;
ALTER TABLE public.meeting_suggestion_state ADD COLUMN rule_waiting boolean NOT NULL DEFAULT false;
