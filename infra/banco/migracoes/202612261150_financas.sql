-- Contas a pagar (MC18-01). O pagamento fica em linha própria, com o valor e o dia: é dela que o
-- MC18-02 faz o lançamento. Desfazer não apaga, só encerra a linha.
CREATE TABLE bills (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  -- Centavos inteiros, até R$ 9.999.999,99.
  amount_cents integer NOT NULL CHECK (amount_cents BETWEEN 1 AND 999999999),
  due_on date NOT NULL,
  alert_time text CHECK (alert_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  deleted_at timestamptz,
  PRIMARY KEY (owner_id, id)
);
CREATE INDEX bills_por_vencimento ON bills (owner_id, due_on) WHERE deleted_at IS NULL;

CREATE TABLE bill_payments (
  owner_id uuid NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  bill_id uuid NOT NULL,
  amount_cents integer NOT NULL CHECK (amount_cents BETWEEN 1 AND 999999999),
  paid_on date NOT NULL,
  created_at timestamptz NOT NULL,
  undone_at timestamptz,
  PRIMARY KEY (owner_id, id),
  FOREIGN KEY (owner_id, bill_id) REFERENCES bills (owner_id, id)
);
-- Uma baixa só, mesmo com dois aparelhos ao mesmo tempo.
CREATE UNIQUE INDEX bill_payments_um_vivo ON bill_payments (owner_id, bill_id)
  WHERE undone_at IS NULL;

ALTER TABLE bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE bills FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON bills TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON bills TO app_person;

ALTER TABLE bill_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE bill_payments FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON bill_payments TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON bill_payments TO app_person;
