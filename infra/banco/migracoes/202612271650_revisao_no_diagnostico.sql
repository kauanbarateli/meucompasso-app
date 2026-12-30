-- O recebimento de transcrições anota a revisão pedida. Sem a chave na regra, o banco recusa a
-- nota e leva junto o lote inteiro em que ela ia.
ALTER TABLE operation_diagnostics.events DROP CONSTRAINT events_record_check;
ALTER TABLE operation_diagnostics.events ADD CONSTRAINT events_record_keys_v2 CHECK (
  jsonb_typeof(record) = 'object' AND
  record - ARRAY['evento','nome','canal','codigo','duracao_ms','request_id','contagem',
    'falha','modulo','arquivo','versao','account_ref','tela','revisao'] = '{}'::jsonb
) NOT VALID;
