CREATE TABLE accounts (
  owner_id uuid PRIMARY KEY,
  version integer NOT NULL DEFAULT 1,
  -- A conversão falha para região que o banco não conhece.
  timezone text NOT NULL CHECK (timezone(timezone, TIMESTAMPTZ '2000-01-01 00:00+00') IS NOT NULL),
  created_at timestamptz NOT NULL
);

ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON accounts TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));

GRANT SELECT, INSERT, UPDATE, DELETE ON accounts TO app_person;
