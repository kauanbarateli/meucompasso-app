-- A origem pode recusar a lista alterada ou um pedido definitivo sem ter gravado nada.
ALTER TABLE external_operations DROP CONSTRAINT external_operations_reason;
ALTER TABLE external_operations ADD CONSTRAINT external_operations_reason CHECK (reason IN (
  'version_changed', 'rate_limited', 'not_applied', 'confirmation_expired', 'proposed_again',
  'closed_by_person', 'abandoned', 'no_permission', 'list_changed', 'rejected', 'rechecking'
));

-- Uma releitura pode descobrir uma recusa antes de a proposta ser confirmada de novo.
ALTER TABLE external_operations DROP CONSTRAINT external_operations_confirmed;
ALTER TABLE external_operations ADD CONSTRAINT external_operations_confirmed
  CHECK (status IN ('proposed', 'canceled') OR confirmed_at IS NOT NULL
    OR (status = 'refused' AND reason IN ('no_permission', 'list_changed', 'rejected')));
