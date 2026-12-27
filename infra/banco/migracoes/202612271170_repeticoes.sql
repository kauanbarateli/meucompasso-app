-- Contas que se repetem e valores a receber (MC18-03). A regra fica aqui; cada ocorrência é uma
-- conta como as outras, na mesma tabela, com o seu sentido.
CREATE TABLE bill_series (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  amount_cents integer NOT NULL CHECK (amount_cents BETWEEN 1 AND 999999999),
  direction text NOT NULL CHECK (direction IN ('pagar', 'receber')),
  frequency text NOT NULL CHECK (frequency IN ('semanal', 'mensal', 'anual')),
  starts_on date NOT NULL,
  -- O dia original, como 31: cada mês calcula o seu.
  month_day smallint NOT NULL CHECK (month_day BETWEEN 1 AND 31),
  until_on date,
  alert_time text CHECK (alert_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  paused boolean NOT NULL DEFAULT false,
  -- Antes deste dia, o que não existe não é gerado: é o que ficou de fora numa pausa.
  skip_before date,
  -- "Esta e as próximas" encerra uma regra e abre outra, ligada aqui.
  successor_id uuid,
  -- Na regra nova: até quando a anterior ia antes da divisão, para poder desfazer.
  previous_until date,
  -- O dia para o qual já se marcou a próxima geração.
  next_run_on date,
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id)
);

ALTER TABLE bills
  ADD COLUMN direction text NOT NULL DEFAULT 'pagar' CHECK (direction IN ('pagar', 'receber')),
  ADD COLUMN series_id uuid,
  ADD COLUMN series_period text,
  -- Qual versão de qual regra a ocorrência já reflete.
  ADD COLUMN series_mark text,
  -- Mudada à mão: a regra não mexe mais nela.
  ADD COLUMN adjusted boolean NOT NULL DEFAULT false,
  -- Tirada pela regra (pausa ou fim), e não pela pessoa: pode voltar.
  ADD COLUMN removed_by_series boolean NOT NULL DEFAULT false,
  ADD FOREIGN KEY (owner_id, series_id) REFERENCES bill_series (owner_id, id)
    DEFERRABLE INITIALLY DEFERRED;
-- Uma ocorrência por regra e período, mesmo gerando duas vezes.
CREATE UNIQUE INDEX bills_uma_por_periodo ON bills (owner_id, series_id, series_period)
  WHERE series_id IS NOT NULL;

-- A baixa de um valor a receber cria uma entrada.
DO $$
DECLARE nome text;
BEGIN
  SELECT conname INTO STRICT nome FROM pg_constraint
   WHERE conrelid = 'ledger_entries'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%origin%' AND pg_get_constraintdef(oid) LIKE '%kind%';
  EXECUTE format('ALTER TABLE ledger_entries DROP CONSTRAINT %I', nome);
END $$;
ALTER TABLE ledger_entries
  ADD CONSTRAINT ledger_entries_baixa_check CHECK (origin = 'manual' OR kind <> 'transferencia');

ALTER TABLE bill_series ENABLE ROW LEVEL SECURITY;
ALTER TABLE bill_series FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON bill_series TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON bill_series TO app_person;
