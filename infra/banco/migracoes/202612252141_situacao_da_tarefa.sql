-- A tarefa passa a ter situação. Quem está concluída diz quando: os dois andam juntos.
ALTER TABLE tasks ADD COLUMN status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done'));
ALTER TABLE tasks ADD COLUMN completed_at timestamptz;
ALTER TABLE tasks ADD CONSTRAINT tasks_conclusao CHECK ((status = 'done') = (completed_at IS NOT NULL));
