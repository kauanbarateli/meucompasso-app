-- A regra nova é mais larga que a anterior: toda linha já gravada cabe nela.
ALTER TABLE operation_diagnostics.events VALIDATE CONSTRAINT events_record_keys_v2;
