-- Avisos: a ocorrência, o que a pessoa pediu para cada item e os tipos desligados (MC28-01).
-- O item é só tipo e identificador: o módulo não conhece a tabela de quem tem prazo.
CREATE TABLE notices (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  item_type text NOT NULL CHECK (item_type ~ '^[a-z]{1,40}$'),
  item_id uuid NOT NULL,
  -- O horário de parede do aviso e a antecedência: "2026-03-19T17:00|na_hora".
  mark text NOT NULL CHECK (char_length(mark) <= 40),
  due_at timestamptz NOT NULL,
  snoozed_until timestamptz,
  rang_at timestamptz,
  seen_at timestamptz,
  canceled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id),
  -- A mesma ocorrência nunca gera dois registros.
  UNIQUE (owner_id, item_id, mark)
);
CREATE INDEX notices_por_hora ON notices (owner_id, (coalesce(snoozed_until, due_at)));

CREATE TABLE notice_choices (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  item_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  item_type text NOT NULL CHECK (item_type ~ '^[a-z]{1,40}$'),
  -- Nulo: a pessoa tirou o aviso.
  lead text CHECK (lead IN ('na_hora', '10_minutos', '1_hora', '1_dia')),
  hour text CHECK (hour ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  chosen_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, item_id)
);

CREATE TABLE notice_types (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  item_type text NOT NULL CHECK (item_type ~ '^[a-z]{1,40}$'),
  enabled boolean NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id),
  UNIQUE (owner_id, item_type)
);

ALTER TABLE notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE notices FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON notices TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON notices TO app_person;

ALTER TABLE notice_choices ENABLE ROW LEVEL SECURITY;
ALTER TABLE notice_choices FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON notice_choices TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON notice_choices TO app_person;

ALTER TABLE notice_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE notice_types FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON notice_types TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON notice_types TO app_person;
