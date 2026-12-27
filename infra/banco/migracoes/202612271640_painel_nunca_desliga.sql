-- O Painel é a tela inicial: a operação não o desliga, e o banco recusa como já recusa a conta.
ALTER TABLE operation_switches.changes
  ADD CONSTRAINT painel_nunca_desliga CHECK (kind <> 'module' OR target <> 'painel');
