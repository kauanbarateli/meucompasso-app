ALTER TABLE account_exports
  ADD COLUMN file_skipped integer NOT NULL DEFAULT 0 CHECK (file_skipped BETWEEN 0 AND file_cursor);

CREATE INDEX account_export_file_plan_current_object_idx
  ON account_export_file_plan (owner_id, export_id, (metadata->>'id'))
  WHERE metadata->>'current' = 'true';
