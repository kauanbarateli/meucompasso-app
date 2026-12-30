-- A imagem do topo do Painel de cada conta (MS-05, ADR 0143): gravura 1, gravura 2, sem imagem ou
-- foto própria. Fica nula em quem nunca escolheu, que continua com a própria foto ou, sem ela, com
-- a gravura 1: nenhuma linha muda. A foto e o enquadramento seguem nas colunas de antes, também
-- enquanto outra imagem está em uso.
ALTER TABLE account_profiles ADD COLUMN panel_cover_choice text;
-- Os códigos são a lista fechada do domínio; incluir um é uma migração nova.
ALTER TABLE account_profiles ADD CONSTRAINT account_profiles_panel_cover_choice
  CHECK (panel_cover_choice IN ('gravura_1', 'gravura_2', 'sem_imagem', 'foto_propria')) NOT VALID;

-- A cópia do Mac (ADR 0037).
CREATE VIEW sync_panel_cover WITH (security_invoker = true) AS
  SELECT owner_id, owner_id AS id, version,
    jsonb_build_object('choice', panel_cover_choice, 'photo_id', panel_cover_id,
      'focus_x', panel_focus_x, 'focus_y', panel_focus_y) AS fields
  FROM account_profiles;
GRANT SELECT ON sync_panel_cover TO app_person;
