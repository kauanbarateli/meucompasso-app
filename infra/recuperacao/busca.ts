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
  const existente = await conexao.query<{ existe: string | null }>(
    "SELECT to_regclass('public.meeting_search_entries')::text AS existe",
  );
  if (existente.rows[0]?.existe) {
    await conexao.query("DELETE FROM public.meeting_search_entries");
    await conexao.query(`UPDATE public.jobs SET run_at = NULL, version = version + 1
      WHERE kind = 'reunioes' AND entity_type = 'transcricao' AND status = 'pending'`);
    await conexao.query(
      `INSERT INTO public.jobs (owner_id, id, kind, entity_type, entity_id, created_at)
      SELECT t.owner_id, gen_random_uuid(), 'reunioes', 'transcricao', t.id, $1
      FROM public.drive_transcripts t WHERE NOT EXISTS (
        SELECT 1 FROM public.jobs j WHERE j.owner_id=t.owner_id AND j.kind='reunioes'
        AND j.entity_type='transcricao' AND j.entity_id=t.id AND j.status IN ('pending','running'))`,
      [agora],
    );
  }
  return rowCount ?? 0;
}
