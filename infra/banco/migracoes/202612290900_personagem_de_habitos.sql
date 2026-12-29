-- A aparência do personagem de Hábitos de cada conta (MS-08, ADR 0144): corte, cor do cabelo,
-- óculos, cor da pele do desenho, camiseta e se o personagem e os postais aparecem. A linha nasce
-- quando a pessoa salva; antes disso vale o padrão de `modules/habitos/dominio.ts`.
--
-- Os códigos abaixo são a lista fechada do domínio; incluir uma opção é uma migração nova. O tom é
-- uma cor do desenho, com código neutro. Os postais não se guardam: saem do histórico dos hábitos.
CREATE TABLE habit_characters (
  owner_id uuid PRIMARY KEY REFERENCES accounts (owner_id) ON DELETE CASCADE,
  haircut text NOT NULL CHECK (haircut IN ('ondas', 'cachos', 'curto', 'longo')),
  hair_color text NOT NULL CHECK (hair_color IN ('preto', 'castanho', 'ruivo', 'prata')),
  glasses text NOT NULL CHECK (glasses IN ('sem', 'redondos', 'retos')),
  tone text NOT NULL CHECK (tone IN ('tom_1', 'tom_2', 'tom_3', 'tom_4')),
  shirt text NOT NULL CHECK (shirt IN ('preta', 'anil', 'terracota', 'verde')),
  visible boolean NOT NULL,
  version integer NOT NULL CHECK (version > 1),
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL
);
ALTER TABLE habit_characters ENABLE ROW LEVEL SECURITY;
ALTER TABLE habit_characters FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON habit_characters TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE ON habit_characters TO app_person;

-- A exclusão da conta (ADR 0070): tabela criada depois dela traz as duas linhas do papel.
GRANT SELECT, DELETE ON habit_characters TO app_eraser;
CREATE POLICY eliminacao ON habit_characters TO app_eraser
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));

-- A cópia do Mac (ADR 0037). A conta que nunca salvou não tem linha, e o Mac usa o padrão.
CREATE VIEW sync_habit_characters WITH (security_invoker = true) AS
  SELECT owner_id, owner_id AS id, version,
    jsonb_build_object('haircut', haircut, 'hair_color', hair_color, 'glasses', glasses,
      'tone', tone, 'shirt', shirt, 'visible', visible) AS fields
  FROM habit_characters;
GRANT SELECT ON sync_habit_characters TO app_person;
