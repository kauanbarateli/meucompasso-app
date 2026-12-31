-- O arquivo nunca é guardado. O mapeamento pertence à conta bancária e as linhas ao lote.
CREATE TABLE statement_import_maps (
  owner_id uuid NOT NULL,
  account_id uuid NOT NULL,
  mapping jsonb NOT NULL,
  changed_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, account_id),
  FOREIGN KEY (owner_id, account_id) REFERENCES bank_accounts (owner_id, id)
);

CREATE TABLE statement_import_batches (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  account_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  reverted_at timestamptz,
  PRIMARY KEY (owner_id, id),
  UNIQUE (owner_id, id, account_id),
  FOREIGN KEY (owner_id, account_id) REFERENCES bank_accounts (owner_id, id)
);

CREATE TABLE statement_import_rows (
  owner_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  account_id uuid NOT NULL,
  row_number integer NOT NULL CHECK (row_number >= 1),
  occurred_on date NOT NULL,
  description text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 80),
  amount_cents integer NOT NULL CHECK (amount_cents BETWEEN -999999999 AND 999999999 AND amount_cents <> 0),
  occurrence integer NOT NULL CHECK (occurrence BETWEEN 1 AND 5000),
  action text NOT NULL CHECK (action IN ('create', 'link', 'pay')),
  entry_id uuid,
  entry_version integer,
  bill_id uuid,
  bill_version integer,
  payment_id uuid,
  payment_version integer,
  reverted_at timestamptz,
  PRIMARY KEY (owner_id, batch_id, row_number),
  FOREIGN KEY (owner_id, batch_id, account_id)
    REFERENCES statement_import_batches (owner_id, id, account_id),
  FOREIGN KEY (owner_id, account_id) REFERENCES bank_accounts (owner_id, id)
);
-- A ocorrência distingue compras idênticas sem deixar duas transações importarem a mesma linha.
CREATE UNIQUE INDEX statement_import_rows_occurrence ON statement_import_rows
  (owner_id, account_id, occurred_on, amount_cents, description, occurrence)
  WHERE reverted_at IS NULL;

ALTER TABLE statement_import_maps ENABLE ROW LEVEL SECURITY;
ALTER TABLE statement_import_maps FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON statement_import_maps TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON statement_import_maps TO app_person;

ALTER TABLE statement_import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE statement_import_batches FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON statement_import_batches TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON statement_import_batches TO app_person;

ALTER TABLE statement_import_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE statement_import_rows FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON statement_import_rows TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON statement_import_rows TO app_person;
