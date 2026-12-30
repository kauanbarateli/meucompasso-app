-- Andamento da procura de tarefas numa reunião. O conteúdo sugerido fica em meeting_derivatives.
CREATE TABLE public.meeting_suggestion_state (
  owner_id uuid NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  source_revision integer NOT NULL CHECK (source_revision >= 1),
  status text NOT NULL CHECK (status IN ('gerando', 'executando', 'pronto', 'falhou')),
  request_id uuid,
  estimated_cents integer CHECK (estimated_cents >= 0),
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL DEFAULT 'trabalho',
  PRIMARY KEY (owner_id, id),
  FOREIGN KEY (owner_id, id) REFERENCES public.drive_transcripts(owner_id, id) ON DELETE CASCADE
);
ALTER TABLE public.meeting_suggestion_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_suggestion_state FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON public.meeting_suggestion_state TO app_person
  USING (owner_id = (SELECT public.current_owner_id()))
  WITH CHECK (owner_id = (SELECT public.current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.meeting_suggestion_state TO app_person;

-- O que a pessoa decidiu sobre cada sugestão. Sem texto: a fala é lida da própria transcrição,
-- e o identificador é o mesmo da tarefa que a sugestão vira.
CREATE TABLE public.meeting_suggestion_decisions (
  owner_id uuid NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  transcript_id uuid NOT NULL,
  utterance_id text NOT NULL,
  utterance_print text NOT NULL CHECK (utterance_print ~ '^[0-9a-f]{64}$'),
  ordinal integer NOT NULL CHECK (ordinal >= -1),
  status text NOT NULL CHECK (status IN ('aceita', 'recusada', 'desfeita')),
  source_revision integer NOT NULL CHECK (source_revision >= 1),
  task_version integer CHECK (task_version >= 1),
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id),
  FOREIGN KEY (owner_id, transcript_id) REFERENCES public.drive_transcripts(owner_id, id) ON DELETE CASCADE
);
CREATE INDEX meeting_suggestion_decisions_source
  ON public.meeting_suggestion_decisions (owner_id, transcript_id);
ALTER TABLE public.meeting_suggestion_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_suggestion_decisions FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON public.meeting_suggestion_decisions TO app_person
  USING (owner_id = (SELECT public.current_owner_id()))
  WITH CHECK (owner_id = (SELECT public.current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.meeting_suggestion_decisions TO app_person;
