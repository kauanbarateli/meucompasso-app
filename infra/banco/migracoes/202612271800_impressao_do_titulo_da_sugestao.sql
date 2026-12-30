-- A impressão separa sugestões da mesma fala sem guardar outro texto.
ALTER TABLE public.meeting_suggestion_decisions ADD COLUMN title_print text
  CHECK (title_print IS NULL OR title_print ~ '^[0-9a-f]{64}$');
