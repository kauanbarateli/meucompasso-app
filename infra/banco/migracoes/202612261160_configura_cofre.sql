CREATE TABLE vaults (
  owner_id uuid PRIMARY KEY REFERENCES accounts (owner_id) ON DELETE CASCADE,
  id uuid NOT NULL,
  vault_id uuid NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  generation integer NOT NULL DEFAULT 1 CHECK (generation >= 1),
  format smallint NOT NULL CHECK (format = 1),
  state text NOT NULL CHECK (state IN ('unconfirmed', 'confirmed')),
  kdf jsonb NOT NULL,
  password_salt bytea NOT NULL CHECK (octet_length(password_salt) = 16),
  password_envelope bytea NOT NULL
    CHECK (octet_length(password_envelope) = 61 AND get_byte(password_envelope, 0) = 1),
  password_verifier_hash bytea NOT NULL CHECK (octet_length(password_verifier_hash) = 32),
  recovery_envelope bytea NOT NULL
    CHECK (octet_length(recovery_envelope) = 61 AND get_byte(recovery_envelope, 0) = 1),
  recovery_verifier_hash bytea NOT NULL CHECK (octet_length(recovery_verifier_hash) = 32),
  key_proof_hash bytea NOT NULL CHECK (octet_length(key_proof_hash) = 32),
  pass_proof_hash bytea NOT NULL CHECK (octet_length(pass_proof_hash) = 32),
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL
);

CREATE TABLE vault_retired_ids (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id) ON DELETE CASCADE,
  vault_id uuid NOT NULL,
  -- O registro de aposentadoria é imutável durante a vida da conta.
  version integer NOT NULL DEFAULT 1 CHECK (version = 1),
  PRIMARY KEY (owner_id, vault_id)
);

ALTER TABLE vaults ENABLE ROW LEVEL SECURITY;
ALTER TABLE vaults FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON vaults TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON vaults TO app_person;

ALTER TABLE vault_retired_ids ENABLE ROW LEVEL SECURITY;
ALTER TABLE vault_retired_ids FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON vault_retired_ids TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, DELETE ON vault_retired_ids TO app_person;
