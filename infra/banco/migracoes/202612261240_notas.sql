-- Cadernos e notas (MC07-02). "Notas rápidas" é a nota sem caderno.
CREATE TABLE notebooks (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  name text NOT NULL CHECK (name ~ '\S' AND char_length(name) <= 80),
  deleted_at timestamptz,
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id)
);

CREATE TABLE notes (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  notebook_id uuid,
  title text NOT NULL CHECK (char_length(title) <= 200),
  -- O documento, em JSON, conferido pelo serviço. Bytes, como o limite da arquitetura.
  content text NOT NULL CHECK (octet_length(content) <= 524288),
  first_line text NOT NULL CHECK (char_length(first_line) <= 200),
  archived boolean NOT NULL DEFAULT false,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id),
  -- A referência leva o titular: uma nota nunca aponta para caderno de outra conta.
  FOREIGN KEY (owner_id, notebook_id) REFERENCES notebooks (owner_id, id)
);
CREATE INDEX notes_por_caderno ON notes (owner_id, notebook_id);
CREATE INDEX notes_por_alteracao ON notes (owner_id, changed_at DESC, id DESC)
  WHERE deleted_at IS NULL;

ALTER TABLE notebooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE notebooks FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON notebooks TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
ALTER TABLE notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE notes FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON notes TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));

GRANT SELECT, INSERT, UPDATE, DELETE ON notebooks, notes TO app_person;

-- A cópia do Mac. Só o que não está em Excluídas; o que sai da vista chega como remoção.
-- O documento vai quando cabe numa página da cópia e num comando feito sem rede (180 KiB). Acima
-- disso vão o título e a primeira linha, e o texto abre com internet.
CREATE VIEW sync_notebook_records WITH (security_invoker = true) AS
  SELECT owner_id, id, version,
         jsonb_build_object(
           'name', name,
           'created_at', to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
         ) AS fields
  FROM notebooks
  WHERE deleted_at IS NULL;
GRANT SELECT ON sync_notebook_records TO app_person;

CREATE VIEW sync_note_records WITH (security_invoker = true) AS
  SELECT owner_id, id, version,
         jsonb_build_object(
           'title', title,
           'content', CASE WHEN octet_length(content) <= 184320 THEN content END,
           'first_line', first_line, 'notebook_id', notebook_id, 'archived', archived,
           'created_at', to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
           'changed_at', to_char(changed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
         ) AS fields
  FROM notes
  WHERE deleted_at IS NULL;
GRANT SELECT ON sync_note_records TO app_person;
