-- Só as fontes declaradas podem ser autorizadas; o Cofre não pertence ao catálogo.
ALTER TABLE ai_permissions DROP CONSTRAINT ai_permissions_source_module_check;
ALTER TABLE ai_permissions ADD CONSTRAINT ai_permissions_source_module_check
  CHECK (source_module IN ('tarefas', 'biblioteca', 'arquivos', 'notas', 'reunioes'));

-- Um identificador por envio impede repetir o mesmo pedido durante ou depois da resposta.
CREATE TABLE assistant_conversations (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  question text NOT NULL CHECK (char_length(question) BETWEEN 1 AND 2000),
  state text NOT NULL CHECK (state IN ('preparando', 'respondida', 'indisponivel')),
  response jsonb,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id),
  CHECK ((state = 'respondida') = (response IS NOT NULL))
);
CREATE INDEX assistant_conversations_por_prazo ON assistant_conversations (owner_id, created_at);
ALTER TABLE assistant_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE assistant_conversations FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON assistant_conversations TO app_person
  USING (owner_id = (SELECT current_owner_id())) WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON assistant_conversations TO app_person;

-- A exclusão efetiva da conta roda em papel dedicado, inclusive nas tabelas posteriores.
GRANT SELECT, DELETE ON assistant_conversations TO app_eraser;
CREATE POLICY eliminacao ON assistant_conversations TO app_eraser
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));

-- A exclusão pedida fica anotada até a cópia do marcador fora do banco ser confirmada.
CREATE TABLE assistant_conversation_withdrawals (
  owner_id uuid NOT NULL REFERENCES accounts(owner_id),
  conversation_id uuid NOT NULL,
  withdrawn_at timestamptz NOT NULL,
  recorded_at timestamptz,
  PRIMARY KEY (owner_id, conversation_id)
);
ALTER TABLE assistant_conversation_withdrawals ENABLE ROW LEVEL SECURITY;
ALTER TABLE assistant_conversation_withdrawals FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON assistant_conversation_withdrawals TO app_person
  USING (owner_id = (SELECT current_owner_id())) WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON assistant_conversation_withdrawals TO app_person;
GRANT SELECT, DELETE ON assistant_conversation_withdrawals TO app_eraser;
CREATE POLICY eliminacao ON assistant_conversation_withdrawals TO app_eraser
  USING (owner_id = (SELECT current_owner_id())) WITH CHECK (owner_id = (SELECT current_owner_id()));
