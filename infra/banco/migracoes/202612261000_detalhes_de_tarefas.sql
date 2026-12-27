-- Os registros anteriores preservam descrição, situação e data de conclusão.
ALTER TABLE public.tasks ADD COLUMN due_time time;
ALTER TABLE public.tasks ADD COLUMN deleted_at timestamptz;
ALTER TABLE public.tasks DROP CONSTRAINT tasks_status_check;
ALTER TABLE public.tasks ADD CONSTRAINT tasks_status_check
  CHECK (status IN ('open', 'in_progress', 'paused', 'done', 'cancelled'));
ALTER TABLE public.tasks ADD CONSTRAINT tasks_hora_com_dia
  CHECK (due_time IS NULL OR (due_on IS NOT NULL AND due_time < TIME '24:00' AND EXTRACT(SECOND FROM due_time) = 0));
CREATE INDEX tasks_excluidas_por_titular ON public.tasks (owner_id, deleted_at) WHERE deleted_at IS NOT NULL;
