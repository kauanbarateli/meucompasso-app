-- Os atalhos que a pessoa trocou (UX-01, ADR 0110): uma linha por conta, só com combinações de
-- teclas por comando. Sem linha, valem os de fábrica.
CREATE TABLE shortcut_choices (
  owner_id uuid PRIMARY KEY REFERENCES accounts (owner_id) ON DELETE CASCADE,
  combos text NOT NULL CHECK (char_length(combos) <= 4000),
  version integer NOT NULL CHECK (version > 1),
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL
);
ALTER TABLE shortcut_choices ENABLE ROW LEVEL SECURITY;
ALTER TABLE shortcut_choices FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON shortcut_choices TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON shortcut_choices TO app_person;

-- A exclusão da conta (ADR 0070): tabela criada depois dela traz as duas linhas do papel.
GRANT SELECT, DELETE ON shortcut_choices TO app_eraser;
CREATE POLICY eliminacao ON shortcut_choices TO app_eraser
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
