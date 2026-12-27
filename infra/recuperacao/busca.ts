/**
 * O índice da busca é derivado, e a reaplicação das exclusões apaga registro sem passar por
 * comando: as palavras dele ficariam. Depois dela, o índice de quem tem algo nele se refaz.
 */
import type pg from "pg";

/** Um trabalho por conta, o mesmo da publicação: apaga o que está guardado e lê dos originais. */
export async function refazerIndiceDaBusca(conexao: pg.Client, agora: Date) {
  const { rowCount } = await conexao.query(
    `INSERT INTO public.jobs (owner_id, id, kind, entity_type, entity_id, created_at)
     SELECT owner_id, gen_random_uuid(), 'busca', 'indice', owner_id, $1
       FROM (SELECT owner_id FROM public.search_entries
             UNION SELECT owner_id FROM public.search_recents) AS com_indice`,
    [agora],
  );
  return rowCount ?? 0;
}
