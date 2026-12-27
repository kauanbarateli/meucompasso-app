-- A conta Google que escolheu o arquivo, pela identidade que a conexão já guarda (o `sub`), nunca
-- o endereço. Desconectada a conta, a referência fica sem conexão; ligada a mesma conta, volta.
ALTER TABLE google_drive_items
  ADD COLUMN google_identity text CHECK (length(google_identity) BETWEEN 1 AND 255);

UPDATE google_drive_items i SET google_identity = c.external_id
  FROM connections c WHERE c.owner_id = i.owner_id AND c.id = i.connection_id;
