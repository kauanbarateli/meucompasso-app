-- A forma do menu de cada conta (MS-03, ADR 0142): o formato, os atalhos do menu na ordem, os
-- grupos recolhidos e os resumos. Sem linha, vale o padrão (Cápsula).
--
-- Linha separada da aparência: a versão é da linha, e trocar o tema num aparelho não pode recusar a
-- escolha do menu feita em outro. Os códigos abaixo são a lista fechada de `modules/conta/dominio.ts`;
-- incluir um destino é uma migração nova. A repetição quem recusa é o contrato.
CREATE TABLE menu_preferences (
  owner_id uuid PRIMARY KEY REFERENCES accounts (owner_id) ON DELETE CASCADE,
  format text NOT NULL CHECK (format IN ('indice', 'capsula', 'veleiro', 'borda')),
  menu_shortcuts text[] NOT NULL CHECK (
    cardinality(menu_shortcuts) <= 5 AND menu_shortcuts <@ ARRAY['painel', 'tarefas', 'agenda',
      'habitos', 'projetos', 'notas', 'drive', 'reunioes', 'biblioteca', 'estudos', 'financas',
      'cofre', 'capturas', 'ajustes']::text[]
  ),
  collapsed_groups text[] NOT NULL CHECK (
    collapsed_groups <@ ARRAY['meu_dia', 'trabalho', 'pessoal']::text[]
  ),
  summaries boolean NOT NULL,
  version integer NOT NULL CHECK (version > 1),
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL
);
ALTER TABLE menu_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE menu_preferences FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON menu_preferences TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE ON menu_preferences TO app_person;

-- A exclusão da conta (ADR 0070): tabela criada depois dela traz as duas linhas do papel.
GRANT SELECT, DELETE ON menu_preferences TO app_eraser;
CREATE POLICY eliminacao ON menu_preferences TO app_eraser
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));

-- A cópia do Mac (ADR 0037). A conta que nunca escolheu não tem linha, e o Mac usa o padrão.
CREATE VIEW sync_menu_preferences WITH (security_invoker = true) AS
  SELECT owner_id, owner_id AS id, version,
    jsonb_build_object('format', format, 'menu_shortcuts', menu_shortcuts,
      'collapsed_groups', collapsed_groups, 'summaries', summaries) AS fields
  FROM menu_preferences;
GRANT SELECT ON sync_menu_preferences TO app_person;
