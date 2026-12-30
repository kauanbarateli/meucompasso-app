-- Uma queda antes do envio não é pedido de espera. A lista vai inteira porque a regra é uma só.
ALTER TABLE external_operations DROP CONSTRAINT external_operations_reason;
ALTER TABLE external_operations ADD CONSTRAINT external_operations_reason CHECK (reason IN (
  'version_changed', 'rate_limited', 'not_applied', 'confirmation_expired', 'proposed_again',
  'closed_by_person', 'abandoned', 'no_permission', 'list_changed', 'rejected', 'rechecking',
  'attachment_unavailable', 'invalid_message', 'account_disconnected', 'no_response'
)) NOT VALID;
