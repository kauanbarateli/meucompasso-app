-- A referência de ocorrência era a única tabela com dado de pessoa sem versão. Ela só nasce e sai,
-- então fica na primeira; a coluna mantém a regra igual para todas, sem exceção escrita no teste.
ALTER TABLE meeting_occurrence_refs
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version >= 1);
