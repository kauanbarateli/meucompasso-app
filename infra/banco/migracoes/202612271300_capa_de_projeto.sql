-- A capa e o envio pendente pertencem ao mesmo titular do projeto.
ALTER TABLE projects
  ADD COLUMN cover_id uuid,
  ADD COLUMN pending_cover_id uuid,
  ADD FOREIGN KEY (owner_id, cover_id) REFERENCES stored_objects(owner_id, id),
  ADD FOREIGN KEY (owner_id, pending_cover_id) REFERENCES stored_objects(owner_id, id);
CREATE UNIQUE INDEX projects_capa_pendente_unica ON projects (owner_id, pending_cover_id)
  WHERE pending_cover_id IS NOT NULL;
