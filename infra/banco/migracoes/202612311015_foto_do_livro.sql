-- ADR 0149. O serviço anterior não escreve estas colunas.
ALTER TABLE works ADD COLUMN photo_id uuid;
ALTER TABLE works ADD COLUMN pending_photo_id uuid;
ALTER TABLE works ADD CONSTRAINT works_foto_do_titular
  FOREIGN KEY (owner_id, photo_id) REFERENCES stored_objects(owner_id, id) NOT VALID;
ALTER TABLE works ADD CONSTRAINT works_reserva_do_titular
  FOREIGN KEY (owner_id, pending_photo_id) REFERENCES stored_objects(owner_id, id) NOT VALID;
ALTER TABLE works ADD CONSTRAINT works_foto_so_de_livro
  CHECK (kind = 'book' OR (photo_id IS NULL AND pending_photo_id IS NULL)) NOT VALID;
ALTER TABLE works ADD CONSTRAINT works_uma_capa
  CHECK (photo_id IS NULL OR cover_id IS NULL) NOT VALID;
CREATE INDEX works_foto ON works (owner_id, photo_id) WHERE photo_id IS NOT NULL;
CREATE INDEX works_reserva ON works (owner_id, pending_photo_id) WHERE pending_photo_id IS NOT NULL;
