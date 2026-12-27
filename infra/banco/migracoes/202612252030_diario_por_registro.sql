-- Criar confere se o identificador já passou pelo diário, mesmo de registro excluído.
CREATE INDEX change_log_por_registro ON change_log (owner_id, entity_type, entity_id);
