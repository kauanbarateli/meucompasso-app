-- O fuso passa a mudar pelo aplicativo. A sugestão recusada fica na conta, e não no navegador.
ALTER TABLE accounts
  ADD COLUMN declined_timezones text[] NOT NULL DEFAULT '{}',
  -- Nulos até a primeira mudança: vale o cadastro.
  ADD COLUMN changed_at timestamptz,
  ADD COLUMN changed_channel text;
