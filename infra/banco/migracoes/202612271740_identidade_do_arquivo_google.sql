-- A conta Google que escolheu o arquivo, só pelo resumo (HMAC com o titular na entrada), gravado
-- quando a conexão sai. Ligada a mesma conta, a referência volta a apontar para ela.
ALTER TABLE google_drive_items
  ADD COLUMN google_identity_hash bytea CHECK (octet_length(google_identity_hash) = 32);
