-- Se a aplicação partiu do que a pessoa via, sem juntar mudança alheia. Uma exclusão apoiada
-- nesta operação só passa quando sim. Recibo anterior a esta migração não se sabe: vale não.
ALTER TABLE operation_receipts ADD COLUMN applied_on_seen boolean NOT NULL DEFAULT false;
