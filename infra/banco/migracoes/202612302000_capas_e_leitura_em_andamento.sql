-- Capa escolhida na Open Library e leitura em andamento (MS-33, ADR 0147).
-- Só colunas novas e vazias: a versão que está no ar não as lê nem precisa delas.
ALTER TABLE works ADD COLUMN cover_id integer;
ALTER TABLE works ADD CONSTRAINT works_capa
  CHECK (cover_id IS NULL OR (cover_id > 0 AND kind = 'book'));

-- A sessão em curso: começo do trecho, tempo já somado e a versão dela. Ao encerrar, volta a
-- nulo e o tempo vira um registro de leitura.
ALTER TABLE works ADD COLUMN reading_session jsonb;
ALTER TABLE works ADD CONSTRAINT works_leitura_em_andamento
  CHECK (reading_session IS NULL OR (kind = 'book' AND jsonb_typeof(reading_session) = 'object'));

-- Uma leitura em andamento por pessoa, mesmo com dois aparelhos começando juntos.
CREATE UNIQUE INDEX works_uma_leitura_por_pessoa ON works (owner_id)
  WHERE reading_session IS NOT NULL;
