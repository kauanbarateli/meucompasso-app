-- A busca de espaços passa a andar um espaço por vez, guardando o que falta.
ALTER TABLE clickup_discoveries ADD COLUMN progress jsonb;
-- A chave vale, mas não alcança este espaço: o nome fica na tela, com o aviso.
ALTER TABLE clickup_catalog ADD COLUMN no_access boolean NOT NULL DEFAULT false;
