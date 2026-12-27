CREATE TABLE ai_permissions (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  source_module text CHECK (source_module IN ('tarefas', 'biblioteca', 'arquivos')),
  connection_id uuid,
  connection_generation integer,
  policy text NOT NULL CHECK (length(policy) BETWEEN 1 AND 120),
  enabled boolean NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id),
  UNIQUE (owner_id, source_module),
  UNIQUE (owner_id, connection_id),
  CHECK ((source_module IS NULL) <> (connection_id IS NULL)),
  CHECK ((connection_generation IS NULL) = (connection_id IS NULL))
);

CREATE TABLE ai_usage (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  month text NOT NULL CHECK (month ~ '^[0-9]{4}-[0-9]{2}$'),
  requested_at timestamptz NOT NULL,
  sources text[] NOT NULL CHECK (cardinality(sources) > 0),
  tokens bigint CHECK (tokens >= 0),
  reserved_cents bigint NOT NULL CHECK (reserved_cents >= 0),
  cost_cents bigint CHECK (cost_cents >= 0),
  PRIMARY KEY (owner_id, id)
);
CREATE INDEX ai_usage_owner_month ON ai_usage (owner_id, month);

ALTER TABLE ai_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_permissions FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON ai_permissions TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_permissions TO app_person;

ALTER TABLE ai_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_usage FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON ai_usage TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_usage TO app_person;
