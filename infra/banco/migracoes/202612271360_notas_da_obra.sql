-- A nota ligada a uma obra e a posição a que ela se refere (MC17-01, ADR 0102). A nota é de outro
-- módulo: aqui fica só o identificador, sem referência à tabela dela.
CREATE TABLE work_notes (
  owner_id uuid NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  work_id uuid NOT NULL,
  note_id uuid NOT NULL,
  chapter integer CHECK (chapter BETWEEN 1 AND 10000),
  page integer CHECK (page >= 1),
  season integer CHECK (season BETWEEN 1 AND 100),
  episode integer CHECK (episode BETWEEN 1 AND 10000),
  removed_at timestamptz,
  -- Saiu junto com a obra, e volta se a exclusão dela for desfeita.
  removed_with_work boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id),
  -- Sem cascata: quem apaga a obra apaga antes o vínculo e anota no diário.
  FOREIGN KEY (owner_id, work_id) REFERENCES works (owner_id, id),
  CONSTRAINT work_notes_uma_medida
    CHECK ((chapter IS NULL AND page IS NULL) OR (season IS NULL AND episode IS NULL)),
  CONSTRAINT work_notes_episodio_com_temporada CHECK (episode IS NULL OR season IS NOT NULL)
);
-- A mesma nota aparece uma vez em cada obra; o vínculo desligado não ocupa o lugar.
CREATE UNIQUE INDEX work_notes_um_por_par
  ON work_notes (owner_id, work_id, note_id) WHERE removed_at IS NULL;
CREATE INDEX work_notes_por_obra ON work_notes (owner_id, work_id);

ALTER TABLE work_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE work_notes FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON work_notes TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON work_notes TO app_person;
