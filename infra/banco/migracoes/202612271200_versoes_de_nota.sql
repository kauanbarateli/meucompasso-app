-- Duas versões da mesma nota (MC07-03). Quem chega primeiro fica na nota; o texto recusado
-- fica aqui até a pessoa escolher. Depois da escolha, a linha guarda o que sobrou, por 30 dias.
CREATE TABLE note_versions (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  note_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(title) <= 200),
  content text NOT NULL CHECK (octet_length(content) <= 524288),
  -- Onde este texto foi escrito.
  written_channel text NOT NULL,
  -- Vazia enquanto a escolha não vem.
  resolved_at timestamptz,
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id),
  -- A referência leva o titular. Sem cascata: quem apaga a nota apaga antes as versões e anota
  -- no diário, para a cópia do Mac não ficar com o que já saiu.
  FOREIGN KEY (owner_id, note_id) REFERENCES notes (owner_id, id)
);
CREATE INDEX note_versions_por_nota ON note_versions (owner_id, note_id);

ALTER TABLE note_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE note_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON note_versions TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));

GRANT SELECT, INSERT, UPDATE, DELETE ON note_versions TO app_person;

-- A cópia do Mac leva só o que espera escolha, de nota que não está em Excluídas. O documento
-- segue o mesmo limite da nota.
CREATE VIEW sync_note_version_records WITH (security_invoker = true) AS
  SELECT v.owner_id, v.id, v.version,
         jsonb_build_object(
           'note_id', v.note_id, 'title', v.title,
           'content', CASE WHEN octet_length(v.content) <= 184320 THEN v.content END,
           'written_channel', v.written_channel,
           'created_at', to_char(v.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
         ) AS fields
  FROM note_versions v
  JOIN notes n ON n.owner_id = v.owner_id AND n.id = v.note_id
  WHERE v.resolved_at IS NULL AND n.deleted_at IS NULL;
GRANT SELECT ON sync_note_version_records TO app_person;
