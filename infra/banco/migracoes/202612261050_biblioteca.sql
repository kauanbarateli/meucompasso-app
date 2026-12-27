CREATE TABLE works (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id),
  id uuid NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  kind text NOT NULL CHECK (kind = 'book'),
  title text NOT NULL CHECK (title ~ '\S' AND char_length(title) <= 200),
  author text CHECK (char_length(author) <= 200),
  edition text CHECK (char_length(edition) <= 100),
  page_count integer CHECK (page_count > 0),
  page_limit integer GENERATED ALWAYS AS (coalesce(page_count, 2147483647)) STORED,
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  PRIMARY KEY (owner_id, id),
  UNIQUE (owner_id, id, kind, page_limit)
);

CREATE TABLE progress_entries (
  owner_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  version integer NOT NULL CHECK (version >= 1),
  work_id uuid NOT NULL,
  work_kind text NOT NULL DEFAULT 'book' CHECK (work_kind = 'book'),
  page_limit integer NOT NULL,
  page integer CHECK (page BETWEEN 0 AND page_limit),
  minutes integer CHECK (minutes > 0),
  read_on date NOT NULL,
  entry_order bigint GENERATED ALWAYS AS IDENTITY,
  created_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_channel text NOT NULL,
  deleted_at timestamptz,
  CHECK (page IS NOT NULL OR minutes IS NOT NULL),
  PRIMARY KEY (owner_id, id),
  -- O limite segue a obra até quando a escrita acontece fora do caminho de comandos.
  FOREIGN KEY (owner_id, work_id, work_kind, page_limit)
    REFERENCES works (owner_id, id, kind, page_limit) ON UPDATE CASCADE
);

CREATE INDEX progress_entries_por_obra ON progress_entries (owner_id, work_id, read_on DESC, entry_order DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX progress_entries_excluidos ON progress_entries (owner_id, deleted_at)
  WHERE deleted_at IS NOT NULL;

ALTER TABLE works ENABLE ROW LEVEL SECURITY;
ALTER TABLE works FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON works TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));

ALTER TABLE progress_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE progress_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON progress_entries TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));

GRANT SELECT, INSERT, UPDATE, DELETE ON works, progress_entries TO app_person;
