/** A transação já trava as sessões antes de tocar as chaves: evita inversão com a entrega. */
import { randomBytes } from "node:crypto";
import type { PoolClient } from "pg";

async function assumirTitular(conexao: PoolClient, titular: string) {
  await conexao.query("SET LOCAL ROLE app_person");
  await conexao.query("SELECT set_config('app.owner_id', $1, true)", [titular]);
}

/** Para a saída, só o navegador presente; a escolha e o vencimento permanecem. */
export async function trocarChaveDoNavegador(
  conexao: PoolClient,
  titular: string,
  resumos: string[],
) {
  // Sem o cookie, não é possível recuperar a chave antiga nem tocar a dos outros navegadores.
  if (!resumos.length) return;
  await assumirTitular(conexao, titular);
  await conexao.query(
    "UPDATE public.draft_keys SET key_bytes = $3, version = version + 1 WHERE owner_id = $1 AND browser_hash = ANY($2::text[])",
    [titular, resumos, randomBytes(32)],
  );
  await conexao.query("RESET ROLE");
}

/** A troca de senha invalida todas, cada navegador com uma chave independente. */
export async function trocarChavesDaConta(conexao: PoolClient, titular: string) {
  await assumirTitular(conexao, titular);
  const { rows } = await conexao.query<{ browser_hash: string }>(
    "SELECT browser_hash FROM public.draft_keys WHERE owner_id = $1 ORDER BY browser_hash FOR UPDATE",
    [titular],
  );
  for (const linha of rows) {
    await conexao.query(
      "UPDATE public.draft_keys SET key_bytes = $3, version = version + 1 WHERE owner_id = $1 AND browser_hash = $2",
      [titular, linha.browser_hash, randomBytes(32)],
    );
  }
  await conexao.query("RESET ROLE");
}
