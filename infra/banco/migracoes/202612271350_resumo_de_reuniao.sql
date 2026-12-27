-- Registro mínimo de derivados da transcrição; a retirada da origem também remove seu conteúdo.
CREATE TABLE public.meeting_derivatives (
  owner_id uuid NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  transcript_id uuid NOT NULL,
  source_revision integer NOT NULL CHECK (source_revision >= 1),
  kind text NOT NULL CHECK (kind ~ '^[a-z_]{1,40}$'),
  content jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, id),
  FOREIGN KEY (owner_id, transcript_id) REFERENCES public.drive_transcripts(owner_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX meeting_derivatives_one_summary ON public.meeting_derivatives (owner_id, transcript_id)
  WHERE kind = 'resumo';
CREATE INDEX meeting_derivatives_source ON public.meeting_derivatives (owner_id, transcript_id);
ALTER TABLE public.meeting_derivatives ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_derivatives FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON public.meeting_derivatives TO app_person
  USING (owner_id = (SELECT public.current_owner_id()))
  WITH CHECK (owner_id = (SELECT public.current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.meeting_derivatives TO app_person;

-- O estado não contém o resumo; permanece para informar que a revisão mudou.
CREATE TABLE public.meeting_summary_state (
  owner_id uuid NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  source_revision integer NOT NULL CHECK (source_revision >= 1),
  status text NOT NULL CHECK (status IN ('vazio', 'gerando', 'executando', 'pronto', 'falhou', 'desatualizado')),
  request_id uuid,
  estimated_cents integer CHECK (estimated_cents >= 0),
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL DEFAULT 'trabalho',
  PRIMARY KEY (owner_id, id),
  FOREIGN KEY (owner_id, id) REFERENCES public.drive_transcripts(owner_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX meeting_summary_request ON public.meeting_summary_state (owner_id, request_id)
  WHERE request_id IS NOT NULL;
ALTER TABLE public.meeting_summary_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_summary_state FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON public.meeting_summary_state TO app_person
  USING (owner_id = (SELECT public.current_owner_id()))
  WITH CHECK (owner_id = (SELECT public.current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.meeting_summary_state TO app_person;
