-- Regras pessoais que podem ser desfeitas (MC25-03, ADR 0126). A regra só cria registro pessoal e
-- reversível, e cada coisa que ela fez fica no histórico.
CREATE TABLE public.personal_rules (
  owner_id uuid NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  model text NOT NULL CHECK (model ~ '^[a-z]+\.[a-z_]+$'),
  scope jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('ativa', 'desligada', 'suspensa', 'pausada')),
  notice text CHECK (notice IN ('suspensa', 'pausada', 'limite', 'sem_busca')),
  notice_at timestamptz,
  armed_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id),
  CHECK ((notice IS NULL) = (notice_at IS NULL))
);

CREATE TABLE public.personal_rule_runs (
  owner_id uuid NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  rule_id uuid NOT NULL,
  source_id uuid NOT NULL,
  reason text CHECK (reason ~ '^[a-z_]+$'),
  created_at timestamptz NOT NULL,
  undone_at timestamptz,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id),
  FOREIGN KEY (owner_id, rule_id) REFERENCES public.personal_rules(owner_id, id)
);
CREATE INDEX personal_rule_runs_recent
  ON public.personal_rule_runs (owner_id, rule_id, created_at DESC);

-- Uma linha por item e regra: a mesma sugestão processada de novo não vira outro registro. O item
-- acima do limite fica anotado, sem registro.
CREATE TABLE public.personal_rule_items (
  owner_id uuid NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  rule_id uuid NOT NULL,
  run_id uuid NOT NULL,
  key uuid NOT NULL,
  title text NOT NULL,
  record_id uuid,
  status text NOT NULL CHECK (status IN ('criada', 'desfeita', 'mantida', 'limite')),
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id),
  UNIQUE (owner_id, rule_id, key),
  FOREIGN KEY (owner_id, run_id) REFERENCES public.personal_rule_runs(owner_id, id),
  CHECK ((status = 'limite') = (record_id IS NULL))
);
CREATE INDEX personal_rule_items_run ON public.personal_rule_items (owner_id, run_id);
CREATE INDEX personal_rule_items_day ON public.personal_rule_items (owner_id, rule_id, created_at);

ALTER TABLE public.personal_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.personal_rules FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON public.personal_rules TO app_person
  USING (owner_id = (SELECT public.current_owner_id()))
  WITH CHECK (owner_id = (SELECT public.current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.personal_rules TO app_person;

ALTER TABLE public.personal_rule_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.personal_rule_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON public.personal_rule_runs TO app_person
  USING (owner_id = (SELECT public.current_owner_id()))
  WITH CHECK (owner_id = (SELECT public.current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.personal_rule_runs TO app_person;

ALTER TABLE public.personal_rule_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.personal_rule_items FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON public.personal_rule_items TO app_person
  USING (owner_id = (SELECT public.current_owner_id()))
  WITH CHECK (owner_id = (SELECT public.current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.personal_rule_items TO app_person;
