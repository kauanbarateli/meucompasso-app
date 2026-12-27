-- Ações propostas pelo assistente e pelos agentes (MC25-02, ADR 0127). Nada aqui executa: a
-- proposta espera o clique da pessoa.
CREATE TABLE public.assistant_proposals (
  owner_id uuid NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  origin text NOT NULL CHECK (origin IN ('assistente', 'agente')),
  agent_client text CHECK (agent_client IN ('agente-claude-code', 'agente-codex')),
  agent_device text CHECK (agent_device ~ '^[A-Za-z0-9_-]{43}$'),
  conversation_id uuid,
  action text NOT NULL CHECK (action ~ '^[a-z]+\.[a-z_]+$'),
  risk text NOT NULL CHECK (risk IN ('reversivel', 'externa', 'financeira')),
  input jsonb NOT NULL,
  dedupe_key text NOT NULL CHECK (length(dedupe_key) BETWEEN 1 AND 1000),
  title text NOT NULL,
  destination text NOT NULL,
  operation_id uuid,
  state text NOT NULL CHECK (state IN ('pendente', 'confirmada', 'recusada', 'cancelada', 'desfeita')),
  created_at timestamptz NOT NULL,
  decided_at timestamptz,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id),
  CHECK ((origin = 'agente') = (agent_device IS NOT NULL AND agent_client IS NOT NULL))
);
CREATE INDEX assistant_proposals_recent ON public.assistant_proposals (owner_id, created_at DESC);
CREATE INDEX assistant_proposals_pending ON public.assistant_proposals (owner_id, dedupe_key)
  WHERE state = 'pendente';
ALTER TABLE public.assistant_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_proposals FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON public.assistant_proposals TO app_person
  USING (owner_id = (SELECT public.current_owner_id()))
  WITH CHECK (owner_id = (SELECT public.current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.assistant_proposals TO app_person;
GRANT SELECT, DELETE ON public.assistant_proposals TO app_eraser;
CREATE POLICY eliminacao ON public.assistant_proposals TO app_eraser
  USING (owner_id = (SELECT public.current_owner_id()))
  WITH CHECK (owner_id = (SELECT public.current_owner_id()));
