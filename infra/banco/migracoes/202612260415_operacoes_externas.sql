-- O que sai para um serviço de fora: proposta, confirmação, execução e conferência (ADR 0020).
CREATE TABLE external_operations (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1,
  -- Sobe a cada vez que a proposta muda ou é apresentada de novo. A confirmação antiga não vale.
  revision integer NOT NULL DEFAULT 1,
  kind text NOT NULL,
  provider text NOT NULL,
  -- A conta conectada: a fila roda um trabalho por vez em cada uma.
  connection_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'proposed'
    CONSTRAINT external_operations_status CHECK (status IN ('proposed', 'confirmed',
      'executing', 'done', 'canceled', 'refused', 'uncertain', 'manual_review')),
  -- Por que chegou aqui. Código nosso, nunca texto do provedor.
  reason text CONSTRAINT external_operations_reason CHECK (reason IN ('version_changed',
    'rate_limited', 'not_applied', 'confirmation_expired', 'proposed_again',
    'closed_by_person', 'abandoned', 'no_permission')),
  -- Texto da pessoa: conta, destino e efeito. Só existe enquanto a operação precisa dele.
  content jsonb,
  -- Por onde saiu: o canal de quem confirmou.
  channel text,
  changed_channel text NOT NULL,
  changed_at timestamptz NOT NULL,
  proposed_at timestamptz NOT NULL,
  confirmed_at timestamptz,
  called_at timestamptz,
  -- Até quando a chamada que saiu pode ter efeito, com os prazos do momento em que "em andamento"
  -- foi gravado. 'infinity': o conector não declarou limite. Nulo: não há chamada. Quem vem
  -- depois lê, e não recalcula: o serviço pode ter reiniciado, ou o conector mudado de versão.
  effect_until timestamptz,
  -- Até quando quem chamou o provedor ainda pode estar esperando a resposta.
  claim_until timestamptz,
  uncertain_at timestamptz,
  next_check_at timestamptz,
  checks integer NOT NULL DEFAULT 0,
  finished_at timestamptz,
  PRIMARY KEY (owner_id, id),
  CONSTRAINT external_operations_content
    CHECK ((status IN ('done', 'canceled', 'refused')) = (content IS NULL)),
  CONSTRAINT external_operations_finished
    CHECK ((status IN ('done', 'canceled', 'refused')) = (finished_at IS NOT NULL)),
  CONSTRAINT external_operations_confirmed
    CHECK (status IN ('proposed', 'canceled') OR confirmed_at IS NOT NULL),
  CONSTRAINT external_operations_effect CHECK ((called_at IS NULL) = (effect_until IS NULL))
);
CREATE INDEX external_operations_por_data ON external_operations (owner_id, proposed_at DESC);

-- Os saltos são os do diagrama da arquitetura, e o banco é quem os garante: um código errado,
-- ou um comando à mão, não pula a confirmação nem repete uma execução.
CREATE FUNCTION guard_external_operation() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog
  AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'proposed' THEN
      RAISE EXCEPTION USING ERRCODE = 'check_violation',
        CONSTRAINT = 'external_operations_transition',
        MESSAGE = 'an external operation starts as proposed';
    END IF;
    NEW.revision := 1;
    RETURN NEW;
  END IF;

  IF (NEW.owner_id, NEW.id, NEW.kind, NEW.provider, NEW.connection_id)
       IS DISTINCT FROM (OLD.owner_id, OLD.id, OLD.kind, OLD.provider, OLD.connection_id)
     OR (NEW.status <> OLD.status AND (OLD.status, NEW.status) NOT IN (
       ('proposed', 'confirmed'), ('proposed', 'canceled'),
       ('confirmed', 'executing'),
       ('executing', 'done'), ('executing', 'proposed'), ('executing', 'refused'),
       ('executing', 'uncertain'),
       ('uncertain', 'done'), ('uncertain', 'proposed'), ('uncertain', 'manual_review'),
       ('manual_review', 'done'), ('manual_review', 'proposed')))
  THEN
    RAISE EXCEPTION USING ERRCODE = 'check_violation',
      CONSTRAINT = 'external_operations_transition', MESSAGE = 'transition not allowed';
  END IF;

  IF NEW.status IN ('done', 'canceled', 'refused') THEN
    NEW.content := NULL;
  ELSIF NEW.content IS DISTINCT FROM OLD.content AND NEW.status <> 'proposed' THEN
    -- A confirmação vale para um conteúdo exato: ele só muda como proposta.
    RAISE EXCEPTION USING ERRCODE = 'check_violation',
      CONSTRAINT = 'external_operations_transition', MESSAGE = 'content is bound';
  END IF;

  IF NEW.status = 'proposed' THEN
    NEW.confirmed_at := NULL;
    NEW.channel := NULL;
    NEW.called_at := NULL;
    NEW.effect_until := NULL;
    NEW.claim_until := NULL;
    NEW.uncertain_at := NULL;
    NEW.next_check_at := NULL;
    NEW.checks := 0;
  END IF;

  IF NEW.status = 'proposed' AND (OLD.status <> 'proposed'
      OR NEW.content IS DISTINCT FROM OLD.content OR NEW.proposed_at <> OLD.proposed_at) THEN
    NEW.revision := OLD.revision + 1;
  ELSE
    NEW.revision := OLD.revision;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER guard BEFORE INSERT OR UPDATE ON external_operations
  FOR EACH ROW EXECUTE FUNCTION guard_external_operation();

ALTER TABLE external_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE external_operations FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON external_operations TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON external_operations TO app_person;
