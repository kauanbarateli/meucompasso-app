ALTER TABLE tasks ADD COLUMN position integer;
UPDATE tasks SET position = title::integer WHERE title = 'Enviar proposta';
