ALTER TABLE account_profiles ADD COLUMN preferred_name text
  CHECK (preferred_name IS NULL OR length(preferred_name) BETWEEN 1 AND 100);

CREATE TABLE account_onboarding (
  owner_id uuid PRIMARY KEY REFERENCES accounts(owner_id) ON DELETE CASCADE,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  current_step text NOT NULL DEFAULT 'boas_vindas',
  completed_steps text[] NOT NULL DEFAULT '{}',
  skipped_steps text[] NOT NULL DEFAULT '{}',
  finished_at timestamptz,
  resume_seen boolean NOT NULL DEFAULT false,
  changed_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  changed_channel text NOT NULL DEFAULT 'web',
  CHECK (current_step = ANY(ARRAY['boas_vindas','perfil','painel','cofre','contas','revisao'])),
  CHECK (completed_steps <@ ARRAY['boas_vindas','perfil','painel','cofre','contas','revisao']::text[]),
  CHECK (skipped_steps <@ ARRAY['boas_vindas','perfil','painel','cofre','contas','revisao']::text[]),
  CHECK (NOT (completed_steps && skipped_steps))
);
ALTER TABLE account_onboarding ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_onboarding FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON account_onboarding TO app_person
  USING (owner_id = (SELECT current_owner_id())) WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON account_onboarding TO app_person;
INSERT INTO account_onboarding(owner_id, current_step, finished_at)
  SELECT owner_id, 'revisao', statement_timestamp() FROM accounts;
CREATE VIEW sync_account_onboarding WITH (security_invoker = true) AS
  SELECT owner_id, owner_id AS id, version,
    jsonb_build_object('current_step', current_step, 'completed_steps', completed_steps,
      'skipped_steps', skipped_steps, 'finished', finished_at IS NOT NULL, 'finished_at', finished_at, 'resume_seen', resume_seen) AS fields
  FROM account_onboarding;
CREATE VIEW sync_account_preferred_name WITH (security_invoker = true) AS
  SELECT p.owner_id, p.owner_id AS id, p.version, jsonb_build_object(
    'name', COALESCE(p.display_name, i.name), 'preferred_name', p.preferred_name,
    'email', i.email, 'fuso', a.timezone, 'photo_id', p.photo_id, 'links', p.links) AS fields
  FROM account_profiles p JOIN accounts a ON a.owner_id = p.owner_id CROSS JOIN current_owner_profile() i;
GRANT SELECT ON sync_account_onboarding, sync_account_preferred_name TO app_person;
