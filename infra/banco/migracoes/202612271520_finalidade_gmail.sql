-- O pedido é vinculado à finalidade para não reativar o Gmail em outro consentimento.
ALTER TABLE connection_requests DROP CONSTRAINT connection_requests_finalidade_check;
ALTER TABLE connection_requests ADD CONSTRAINT connection_requests_finalidade_check
  CHECK (finalidade IN ('fotos', 'drive', 'drive_amplo', 'gmail'));
