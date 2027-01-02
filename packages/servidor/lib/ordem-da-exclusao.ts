/**
 * A ordem em que os módulos apagam a conta sai das referências do banco, e não da lista (ADR
 * 0070): quem referencia a tabela de outro módulo sai antes dele. Módulo novo entra na ordem
 * sozinho, pelo inventário e pela chave estrangeira.
 */
import { sql } from "kysely";
import type { ModuloNoServidor, Transacao } from "../modulo.ts";

export interface Referencia {
  /** `esquema.tabela`, como no inventário. */
  de: string;
  para: string;
}

export async function lerReferencias(banco: Transacao): Promise<Referencia[]> {
  const { rows } = await sql<Referencia>`
    SELECT DISTINCT fn.nspname || '.' || f.relname AS de, pn.nspname || '.' || p.relname AS para
      FROM pg_constraint k
      JOIN pg_class f ON f.oid = k.conrelid JOIN pg_namespace fn ON fn.oid = f.relnamespace
      JOIN pg_class p ON p.oid = k.confrelid JOIN pg_namespace pn ON pn.oid = p.relnamespace
     WHERE k.contype = 'f' AND k.conrelid <> k.confrelid
  `.execute(banco);
  return rows;
}

/**
 * A conta em si. Quase tudo a referencia, e nenhum módulo a apaga: ela sai no fim, pelo serviço.
 * Estar no inventário de um módulo não faz dela uma dependência entre módulos.
 */
export const RAIZ_DA_CONTA = "public.accounts";

/** Entre módulos sem relação, vale a ordem da lista. Referência em círculo não tem ordem. */
export function ordemDaExclusao(
  modulos: readonly ModuloNoServidor[],
  referencias: readonly Referencia[],
): ModuloNoServidor[] {
  const dono = new Map<string, ModuloNoServidor>();
  for (const modulo of modulos)
    for (const { tabela } of modulo.inventario) dono.set(tabela, modulo);
  const antes = new Map(modulos.map((modulo) => [modulo, new Set<ModuloNoServidor>()]));
  for (const { de, para } of referencias) {
    const [filho, pai] = [dono.get(de), dono.get(para)];
    if (para !== RAIZ_DA_CONTA && filho && pai && filho !== pai) antes.get(pai)?.add(filho);
  }
  const ordem: ModuloNoServidor[] = [];
  const faltam = new Set(modulos);
  while (faltam.size) {
    const proximo = [...faltam].find((modulo) =>
      [...(antes.get(modulo) ?? [])].every((filho) => !faltam.has(filho)),
    );
    if (!proximo) {
      const presos = [...faltam].map(({ id }) => id).join(", ");
      throw new Error(`Módulos com referência em círculo, sem ordem para excluir: ${presos}.`);
    }
    ordem.push(proximo);
    faltam.delete(proximo);
  }
  return ordem;
}
