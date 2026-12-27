-- Avisos de segurança usam a mesma fila e retenção dos demais avisos da conta.
ALTER TABLE identity.email_outbox DROP CONSTRAINT email_outbox_kind_check;
ALTER TABLE identity.email_outbox ADD CONSTRAINT email_outbox_kind_check
  CHECK (kind IN ('confirmacao', 'troca', 'recuperacao', 'disputa', 'senha_trocada',
    'email_trocado', 'aviso', 'exclusao', 'seguranca'));
ALTER TABLE identity.email_sent DROP CONSTRAINT email_sent_kind_check;
ALTER TABLE identity.email_sent ADD CONSTRAINT email_sent_kind_check
  CHECK (kind IN ('confirmacao', 'troca', 'recuperacao', 'disputa', 'senha_trocada',
    'email_trocado', 'aviso', 'exclusao', 'seguranca'));
