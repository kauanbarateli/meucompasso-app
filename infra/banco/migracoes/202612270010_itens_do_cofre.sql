-- O servidor guarda só o envelope autenticado e os metadados necessários ao conflito e à limpeza.
CREATE TABLE vault_items (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id) ON DELETE CASCADE,
  item_id uuid NOT NULL,
  version bigint NOT NULL CHECK (version BETWEEN 1 AND 9007199254740991),
  envelope bytea NOT NULL CHECK (
    octet_length(envelope) BETWEEN 285 AND 32797
    AND (octet_length(envelope) - 29) % 256 = 0
    AND get_byte(envelope, 0) = 1
  ),
  deleted_at timestamptz,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, item_id)
);
CREATE INDEX vault_items_excluidos ON vault_items (owner_id, deleted_at) WHERE deleted_at IS NOT NULL;
ALTER TABLE vault_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE vault_items FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON vault_items TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON vault_items TO app_person;
