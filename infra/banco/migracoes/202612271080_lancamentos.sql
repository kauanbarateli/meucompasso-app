-- Contas bancárias, lançamentos e a preferência de ocultar valores (MC18-02). Saldo não se guarda:
-- ele se calcula do saldo inicial e dos lançamentos.
CREATE TABLE bank_accounts (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  kind text NOT NULL CHECK (kind IN ('corrente', 'poupanca', 'dinheiro', 'investimento')),
  initial_cents integer NOT NULL CHECK (initial_cents BETWEEN -999999999 AND 999999999),
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id)
);

CREATE TABLE ledger_entries (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  -- No lançamento de uma baixa, é o identificador do pagamento.
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  kind text NOT NULL CHECK (kind IN ('entrada', 'saida', 'transferencia')),
  amount_cents integer NOT NULL CHECK (amount_cents BETWEEN 1 AND 999999999),
  occurred_on date NOT NULL,
  description text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 80),
  category text CHECK (category ~ '^[a-z]{1,30}$'),
  account_id uuid,
  destination_id uuid,
  origin text NOT NULL CHECK (origin IN ('manual', 'conta_a_pagar')),
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  deleted_at timestamptz,
  PRIMARY KEY (owner_id, id),
  FOREIGN KEY (owner_id, account_id) REFERENCES bank_accounts (owner_id, id),
  FOREIGN KEY (owner_id, destination_id) REFERENCES bank_accounts (owner_id, id),
  -- A transferência são dois lados de um registro só.
  CHECK ((kind = 'transferencia') = (destination_id IS NOT NULL)),
  CHECK (destination_id IS NULL OR (account_id IS NOT NULL AND account_id <> destination_id)),
  CHECK (origin = 'manual' OR kind = 'saida')
);
CREATE INDEX ledger_entries_por_dia ON ledger_entries (owner_id, occurred_on)
  WHERE deleted_at IS NULL;

CREATE TABLE money_preferences (
  owner_id uuid PRIMARY KEY REFERENCES accounts (owner_id),
  version integer NOT NULL CHECK (version >= 1),
  hidden boolean NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL
);

-- Cada baixa feita antes ganha um lançamento só, sem conta e sem categoria. O identificador é o do
-- pagamento: rodar de novo não repete. Roda com o papel que migra, que passa pelas políticas.
INSERT INTO ledger_entries (owner_id, id, kind, amount_cents, occurred_on, description, origin,
    created_at, changed_at, changed_channel)
  SELECT p.owner_id, p.id, 'saida', p.amount_cents, p.paid_on, b.name, 'conta_a_pagar',
         p.created_at, p.created_at, b.changed_channel
    FROM bill_payments p
    JOIN bills b ON b.owner_id = p.owner_id AND b.id = p.bill_id
   WHERE p.undone_at IS NULL
  ON CONFLICT (owner_id, id) DO NOTHING;

ALTER TABLE bank_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank_accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON bank_accounts TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON bank_accounts TO app_person;

ALTER TABLE ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE ledger_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON ledger_entries TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON ledger_entries TO app_person;

ALTER TABLE money_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE money_preferences FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON money_preferences TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON money_preferences TO app_person;
