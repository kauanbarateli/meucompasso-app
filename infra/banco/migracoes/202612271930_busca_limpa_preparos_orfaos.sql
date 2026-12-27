-- Preparos pendentes ou falhados não podem manter a busca incompleta depois da retirada.
CREATE OR REPLACE FUNCTION public.remover_indexacao_da_transcricao() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  DELETE FROM public.jobs
  WHERE owner_id = OLD.owner_id AND owner_id = public.current_owner_id()
    AND kind = 'reunioes' AND entity_type = 'transcricao' AND entity_id = OLD.id
    AND status IN ('pending', 'failed');
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.remover_indexacao_da_transcricao() FROM PUBLIC;

-- Corrige falhas já órfãs, sem alcançar trabalho de outra finalidade.
DELETE FROM public.jobs j
WHERE j.kind = 'reunioes' AND j.entity_type = 'transcricao' AND j.status = 'failed'
  AND NOT EXISTS (SELECT 1 FROM public.drive_transcripts t
                  WHERE t.owner_id = j.owner_id AND t.id = j.entity_id);
