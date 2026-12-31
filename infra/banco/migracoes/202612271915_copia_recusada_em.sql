-- O prazo da renovação do acesso conta da primeira recusa do Google, não do pedido da cópia: uma
-- cópia que esperou na fila não perde a vez de renovar (ADR 0116).
ALTER TABLE drive_copies ADD COLUMN refused_at timestamptz;
