-- A capa é privada e só aponta para objetos do mesmo titular.
ALTER TABLE account_profiles
  ADD COLUMN panel_cover_id uuid,
  ADD COLUMN panel_focus_x integer NOT NULL DEFAULT 5000 CHECK (panel_focus_x BETWEEN 0 AND 10000),
  ADD COLUMN panel_focus_y integer NOT NULL DEFAULT 5000 CHECK (panel_focus_y BETWEEN 0 AND 10000),
  ADD FOREIGN KEY (owner_id, panel_cover_id) REFERENCES stored_objects(owner_id, id);
