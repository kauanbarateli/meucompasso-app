-- Cartão, parcelas e fatura (MC19-03). Nenhum total se guarda: a fatura é a soma dos itens dela, e
-- o que foi pago é a soma das partes dos pagamentos.
CREATE TABLE credit_cards (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  -- Em mês mais curto, vale o último dia.
  closing_day smallint NOT NULL CHECK (closing_day BETWEEN 1 AND 31),
  due_day smallint NOT NULL CHECK (due_day BETWEEN 1 AND 31),
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id)
);

CREATE TABLE card_purchases (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  card_id uuid NOT NULL,
  description text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 80),
  category text NOT NULL CHECK (category ~ '^[a-z]{1,30}$'),
  amount_cents integer NOT NULL CHECK (amount_cents BETWEEN 1 AND 999999999),
  installments smallint NOT NULL CHECK (installments BETWEEN 1 AND 48),
  bought_on date NOT NULL,
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  deleted_at timestamptz,
  PRIMARY KEY (owner_id, id),
  FOREIGN KEY (owner_id, card_id) REFERENCES credit_cards (owner_id, id)
);

-- O que entra numa fatura: parcela, estorno (negativo), juros e ajuste. O mês e as datas ficam
-- gravados: mudar o dia do cartão não muda item de fatura.
CREATE TABLE card_items (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  card_id uuid NOT NULL,
  purchase_id uuid,
  kind text NOT NULL CHECK (kind IN ('parcela', 'estorno', 'juros', 'ajuste')),
  installment smallint,
  installments smallint,
  description text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 80),
  category text NOT NULL CHECK (category ~ '^[a-z]{1,30}$'),
  amount_cents integer NOT NULL
    CHECK (amount_cents <> 0 AND amount_cents BETWEEN -999999999 AND 999999999),
  invoice_month text NOT NULL CHECK (invoice_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  closes_on date NOT NULL,
  due_on date NOT NULL,
  occurred_on date NOT NULL,
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  deleted_at timestamptz,
  PRIMARY KEY (owner_id, id),
  FOREIGN KEY (owner_id, card_id) REFERENCES credit_cards (owner_id, id),
  FOREIGN KEY (owner_id, purchase_id) REFERENCES card_purchases (owner_id, id),
  CHECK ((kind = 'parcela') = (purchase_id IS NOT NULL)),
  CHECK (kind = 'ajuste' OR (kind = 'estorno') = (amount_cents < 0))
);
CREATE INDEX card_items_por_cartao ON card_items (owner_id, card_id);

CREATE TABLE card_payments (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  -- No pagamento com lançamento novo, é também o identificador do lançamento.
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  card_id uuid NOT NULL,
  ledger_id uuid NOT NULL,
  -- O lançamento já existia: desfazer só o solta.
  linked boolean NOT NULL,
  amount_cents integer NOT NULL CHECK (amount_cents BETWEEN 1 AND 999999999),
  paid_on date NOT NULL,
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  undone_at timestamptz,
  PRIMARY KEY (owner_id, id),
  FOREIGN KEY (owner_id, card_id) REFERENCES credit_cards (owner_id, id),
  FOREIGN KEY (owner_id, ledger_id) REFERENCES ledger_entries (owner_id, id)
);
CREATE UNIQUE INDEX card_payments_um_por_lancamento ON card_payments (owner_id, ledger_id)
  WHERE undone_at IS NULL;

-- Quanto de cada pagamento foi para cada categoria de cada fatura. A soma é o valor pago.
CREATE TABLE card_payment_parts (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  payment_id uuid NOT NULL,
  invoice_month text NOT NULL CHECK (invoice_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  category text NOT NULL CHECK (category ~ '^[a-z]{1,30}$'),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  -- Negativa é o crédito usado naquele pagamento.
  amount_cents bigint NOT NULL CHECK (amount_cents <> 0),
  PRIMARY KEY (owner_id, payment_id, invoice_month, category),
  FOREIGN KEY (owner_id, payment_id) REFERENCES card_payments (owner_id, id)
);

ALTER TABLE credit_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE credit_cards FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON credit_cards TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON credit_cards TO app_person;

ALTER TABLE card_purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE card_purchases FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON card_purchases TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON card_purchases TO app_person;

ALTER TABLE card_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE card_items FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON card_items TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON card_items TO app_person;

ALTER TABLE card_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE card_payments FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON card_payments TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON card_payments TO app_person;

ALTER TABLE card_payment_parts ENABLE ROW LEVEL SECURITY;
ALTER TABLE card_payment_parts FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON card_payment_parts TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON card_payment_parts TO app_person;
