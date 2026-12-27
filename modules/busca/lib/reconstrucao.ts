/** O pedido, de quem opera, para refazer o índice de todas as contas (`pnpm busca:refazer`). */
import { identificador } from "@app/base/identificadores";
import type { Instante } from "@app/base/tempo";
import type { Banco } from "@app/servidor/banco";
import { sql } from "kysely";

/** Devolve quantas contas entraram na fila. Cada uma é gravada em nome do próprio titular. */
export async function pedirReconstrucaoDaBusca(banco: Banco, agora: Instante) {
  const { rows: contas } = await banco.comoExecutor((transacao) =>
    sql<{ owner_id: string }>`SELECT owner_id FROM accounts ORDER BY owner_id`.execute(transacao),
  );
  let naFila = 0;
  for (const { owner_id } of contas) {
    const { numAffectedRows } = await banco.comoPessoa(identificador(owner_id), (transacao) =>
      sql`
        INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
        SELECT ${owner_id}::uuid, gen_random_uuid(), 'busca', 'indice', ${owner_id}::uuid,
               ${agora}::timestamptz
         WHERE EXISTS (SELECT 1 FROM search_entries) OR EXISTS (SELECT 1 FROM search_recents)
      `.execute(transacao),
    );
    if (numAffectedRows) naFila++;
  }
  return naFila;
}
