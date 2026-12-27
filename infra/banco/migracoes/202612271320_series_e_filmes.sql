-- Séries e filmes usam a mesma obra do livro, cada tipo com a sua medida (MC17-01): página para
-- livro, temporada e episódio para série, minuto para filme.
ALTER TABLE works DROP CONSTRAINT works_kind_check;
ALTER TABLE works ADD CONSTRAINT works_kind_check CHECK (kind IN ('book', 'series', 'film'));

ALTER TABLE works
  ADD COLUMN release_year integer CHECK (release_year BETWEEN 1800 AND 2200),
  ADD COLUMN duration_minutes integer CHECK (duration_minutes BETWEEN 1 AND 100000),
  -- Uma posição por temporada, com o total de episódios quando a pessoa sabe.
  ADD COLUMN season_episodes integer[]
    CHECK (cardinality(season_episodes) BETWEEN 1 AND 100 AND 0 < ALL (season_episodes)),
  -- A escolha da pessoa. Vale até haver registro de progresso mais novo que ela.
  ADD COLUMN status text
    CHECK (status IN ('quero_ver', 'em_andamento', 'concluido', 'abandonado')),
  ADD COLUMN status_at timestamptz,
  ADD COLUMN deleted_at timestamptz,
  ADD CONSTRAINT works_medida_do_tipo CHECK (
    (kind = 'series') = (season_episodes IS NOT NULL)
    AND (kind = 'film') = (duration_minutes IS NOT NULL)
    AND (kind = 'book' OR (page_count IS NULL AND author IS NULL AND edition IS NULL))
  );

-- O limite que segue a obra até os registros passa a valer também para o minuto do filme.
ALTER TABLE works ALTER COLUMN page_limit
  SET EXPRESSION AS (coalesce(page_count, duration_minutes, 2147483647));
CREATE INDEX works_excluidas ON works (owner_id, deleted_at) WHERE deleted_at IS NOT NULL;

ALTER TABLE progress_entries DROP CONSTRAINT progress_entries_work_kind_check;
ALTER TABLE progress_entries ADD CONSTRAINT progress_entries_work_kind_check
  CHECK (work_kind IN ('book', 'series', 'film'));
-- A exigência de página ou minutos passa a valer só para livro.
DO $$
DECLARE nome text;
BEGIN
  SELECT conname INTO STRICT nome FROM pg_constraint
   WHERE conrelid = 'progress_entries'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%minutes IS NOT NULL%';
  EXECUTE format('ALTER TABLE progress_entries DROP CONSTRAINT %I', nome);
END $$;

ALTER TABLE progress_entries
  ADD COLUMN season integer CHECK (season BETWEEN 1 AND 100),
  -- Quantos episódios da temporada já foram vistos.
  ADD COLUMN episode integer CHECK (episode BETWEEN 0 AND 10000),
  ADD COLUMN film_minute integer CHECK (film_minute >= 0),
  ADD CONSTRAINT progress_entries_medida_do_tipo CHECK (
    (work_kind = 'book') = (page IS NOT NULL OR minutes IS NOT NULL)
    AND (work_kind = 'series') = (season IS NOT NULL)
    AND (season IS NULL) = (episode IS NULL)
    AND (work_kind = 'film') = (film_minute IS NOT NULL)
  ),
  -- Reduzir a duração não passa por cima do que já foi visto. O registro desfeito não conta.
  ADD CONSTRAINT progress_entries_dentro_da_duracao
    CHECK (deleted_at IS NOT NULL OR film_minute <= page_limit);
