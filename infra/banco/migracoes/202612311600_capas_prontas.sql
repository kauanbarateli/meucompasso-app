-- ADR 0150. As duas colunas começam nulas. O leitor antigo não recebe códigos novos em choice.
ALTER TABLE account_profiles ADD COLUMN panel_cover_scene text
  CHECK (panel_cover_scene IN ('farol', 'dunas', 'aurora', 'trem', 'garca', 'baloes', 'casario', 'baleia'));
ALTER TABLE projects ADD COLUMN cover_scene text
  CHECK (cover_scene IN ('farol', 'dunas', 'aurora', 'trem', 'garca', 'baloes', 'casario', 'baleia'));

CREATE OR REPLACE VIEW sync_panel_cover WITH (security_invoker = true) AS
  SELECT owner_id, owner_id AS id, version,
    jsonb_build_object('choice', panel_cover_choice, 'photo_id', panel_cover_id,
      'focus_x', panel_focus_x, 'focus_y', panel_focus_y)
    || CASE WHEN panel_cover_choice = 'gravura_1' AND panel_cover_scene IS NOT NULL
            THEN jsonb_build_object('scene', panel_cover_scene) ELSE '{}'::jsonb END AS fields
  FROM account_profiles;

CREATE OR REPLACE VIEW sync_project_records WITH (security_invoker = true) AS
  SELECT owner_id, id, version,
         jsonb_build_object(
           'name', name, 'description', description, 'archived', archived,
           'cover_id', cover_id, 'pending_cover_id', pending_cover_id,
           'created_at', to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
         ) || CASE WHEN cover_scene IS NOT NULL THEN jsonb_build_object('cover_scene', cover_scene)
                   ELSE '{}'::jsonb END AS fields
  FROM projects WHERE deleted_at IS NULL;
