-- Toda tabela com titular ao alcance de quem apaga a conta (LG-02, ADR 0070).
--
-- Ameaça: uma tabela criada depois da exclusão ficar sem a permissão e a política do papel, a
-- exclusão parar nela e a conta ficar no meio, com parte dos dados apagada. Motivo: as duas
-- linhas na migração de cada tabela dependem de alguém lembrar, e a junção de andares aplica
-- migrações em ordem que ninguém escreveu. Limite: só alcança o que tem `owner_id` e segurança
-- por linha, nos esquemas da migração 202612271230; dá apagar e ler, e só na conta da transação.

-- O `migrar.ts` chama depois das migrações. Quem já tem a política fica como está. Não é
-- `SECURITY DEFINER`: só o dono das tabelas consegue o que ela faz.
CREATE FUNCTION public.cobrir_exclusao() RETURNS void
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  tabela regclass;
BEGIN
  FOR tabela IN
    SELECT c.oid
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'owner_id' AND NOT a.attisdropped
     WHERE c.relkind IN ('r', 'p') AND c.relrowsecurity
       AND n.nspname IN ('public', 'connection_private')
       AND NOT EXISTS (SELECT FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'eliminacao')
  LOOP
    EXECUTE format('GRANT SELECT, DELETE ON %s TO app_eraser', tabela);
    EXECUTE format(
      'CREATE POLICY eliminacao ON %s TO app_eraser
         USING (owner_id = (SELECT public.current_owner_id()))
         WITH CHECK (owner_id = (SELECT public.current_owner_id()))',
      tabela
    );
  END LOOP;
END
$$;
REVOKE ALL ON FUNCTION public.cobrir_exclusao() FROM PUBLIC;
