-- A concessão na origem e o uso local são decisões diferentes.
ALTER TABLE connection_permissions ADD COLUMN disabled_at timestamptz;
