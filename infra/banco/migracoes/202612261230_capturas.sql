-- Capturas: o texto guardado e, quando decidido, o destino dele (MC07-01).
CREATE TABLE captures (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  content text NOT NULL CHECK (content ~ '\S' AND char_length(content) <= 10000),
  archived boolean NOT NULL DEFAULT false,
  -- Sem chave estrangeira: o destino é de outro módulo e pode ser excluído sem levar a captura.
  destination_type text CHECK (destination_type ~ '^[a-z_]{1,40}$'),
  destination_id uuid,
  converted_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  CHECK ((destination_type IS NULL) = (destination_id IS NULL)),
  PRIMARY KEY (owner_id, id)
);
-- Uma captura tem um destino só (as colunas), e um destino vem de uma captura só.
CREATE UNIQUE INDEX captures_um_destino ON captures (owner_id, destination_type, destination_id);
CREATE INDEX captures_por_data ON captures (owner_id, created_at DESC, id DESC)
  WHERE deleted_at IS NULL;

ALTER TABLE captures ENABLE ROW LEVEL SECURITY;
ALTER TABLE captures FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON captures TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));

GRANT SELECT, INSERT, UPDATE, DELETE ON captures TO app_person;
