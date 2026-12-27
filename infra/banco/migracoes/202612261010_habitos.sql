-- Hábitos: o hábito, a meta com vigência, a marca do dia e os períodos parados (MC14-01).
CREATE TABLE habits (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  name text NOT NULL CHECK (name ~ '\S' AND char_length(name) <= 200),
  icon text NOT NULL DEFAULT 'target'
    CHECK (icon IN ('target', 'steps', 'book', 'graduation', 'sprout', 'flame')),
  started_on date NOT NULL,
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id)
);

-- Nenhuma chave apaga em cascata: a pessoa pode apagar estas linhas, e apagar uma não leva outra.
-- A meta vale da segunda em diante: mudar hoje não toca a linha de uma semana passada.
CREATE TABLE habit_goals (
  owner_id uuid NOT NULL,
  habit_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  effective_from date NOT NULL CHECK (extract(isodow FROM effective_from) = 1),
  weekly_target integer NOT NULL CHECK (weekly_target BETWEEN 1 AND 7),
  PRIMARY KEY (owner_id, habit_id, effective_from),
  FOREIGN KEY (owner_id, habit_id) REFERENCES habits (owner_id, id)
);

-- A chave é a garantia de uma marca por dia, venha o pedido de onde vier.
CREATE TABLE habit_marks (
  owner_id uuid NOT NULL,
  habit_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  marked_on date NOT NULL,
  -- O estudo entra por outra migração, com o que ele precisar.
  origin text NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual')),
  created_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, habit_id, marked_on),
  FOREIGN KEY (owner_id, habit_id) REFERENCES habits (owner_id, id)
);

-- Parado de starts_on até a véspera de resumes_on. Arquivar para do mesmo jeito que pausar.
CREATE TABLE habit_pauses (
  owner_id uuid NOT NULL,
  habit_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  reason text NOT NULL CHECK (reason IN ('pause', 'archive')),
  starts_on date NOT NULL,
  resumes_on date CHECK (resumes_on > starts_on),
  PRIMARY KEY (owner_id, habit_id, reason, starts_on),
  FOREIGN KEY (owner_id, habit_id) REFERENCES habits (owner_id, id)
);
-- Só um período aberto por motivo.
CREATE UNIQUE INDEX habit_pauses_aberta ON habit_pauses (owner_id, habit_id, reason)
  WHERE resumes_on IS NULL;

ALTER TABLE habits ENABLE ROW LEVEL SECURITY;
ALTER TABLE habits FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON habits TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON habits TO app_person;

ALTER TABLE habit_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE habit_goals FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON habit_goals TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON habit_goals TO app_person;

ALTER TABLE habit_marks ENABLE ROW LEVEL SECURITY;
ALTER TABLE habit_marks FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON habit_marks TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON habit_marks TO app_person;

ALTER TABLE habit_pauses ENABLE ROW LEVEL SECURITY;
ALTER TABLE habit_pauses FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON habit_pauses TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON habit_pauses TO app_person;
