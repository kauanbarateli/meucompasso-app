/**
 * O índice: palavras de cada registro, para achar candidatos. Ele é derivado, se refaz e não
 * decide nada — quem mostra relê a fonte (ADR 0098). Atrasado ou adulterado, no máximo deixa de
 * achar.
 */
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import { type Id, identificador } from "@app/base/identificadores";
import {
  agendar,
  type Contexto,
  type FonteDeBusca,
  type ItemDaBusca,
  type Trabalho,
  travarContadorDeMudancas,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import { palavrasDe, textoPesquisavel } from "../dominio.ts";
import { tabelas } from "./tabelas.ts";

/**
 * O trabalho que refaz o índice de uma conta: a migração grava um, e a restauração de uma cópia
 * grava outro. `indice:<tipo>` anda pela lista, só com identificadores; `lote:<tipo>` escreve uma
 * página. Separados, uma página que falhe de vez não para as seguintes.
 */
const INDICE = "indice";
const LOTE = "lote";
const POR_PAGINA = 200;
const DO_COMECO = identificador("00000000-0000-4000-8000-000000000000");

const palavrasGuardadas = (...textos: string[]) =>
  textos
    .flatMap(palavrasDe)
    .map((palavra) => ` ${palavra}`)
    .join("");

async function gravar(contexto: Contexto, tipo: string, itens: readonly ItemDaBusca[]) {
  if (!itens.length) return;
  await tabelas(contexto)
    .insertInto("search_entries")
    .values(
      itens.map((item) => ({
        owner_id: contexto.titular,
        entity_type: tipo,
        entity_id: item.id,
        version: 1,
        title_words: palavrasGuardadas(item.titulo),
        words: palavrasGuardadas(item.titulo, textoPesquisavel(item)),
        changed_at: item.mudadoEm,
      })),
    )
    .onConflict((conflito) =>
      conflito.columns(["owner_id", "entity_type", "entity_id"]).doUpdateSet((e) => ({
        version: sql<number>`search_entries.version + 1`,
        title_words: e.ref("excluded.title_words"),
        words: e.ref("excluded.words"),
        changed_at: e.ref("excluded.changed_at"),
      })),
    )
    .execute();
}

/** O registro saiu da fonte: saem as palavras dele e a lembrança de ter sido aberto. */
async function esquecer(contexto: Contexto, tipo: string, id: Id) {
  for (const tabela of ["search_entries", "search_recents"] as const) {
    await tabelas(contexto)
      .deleteFrom(tabela)
      .where("owner_id", "=", contexto.titular)
      .where("entity_type", "=", tipo)
      .where("entity_id", "=", id)
      .execute();
  }
}

/** Os trabalhos que montam o índice, pelo nome na fila. Entre parênteses: entra ao lado de `AND`. */
export const daMontagem = sql<boolean>`(entity_type = ${INDICE}
  OR entity_type LIKE ${`${INDICE}:%`} OR entity_type LIKE ${`${LOTE}:%`})`;

/**
 * Antes de refazer: saem as palavras guardadas, para não ficar a do registro que já não existe,
 * a lembrança dos que sumiram e as falhas da montagem anterior.
 */
async function recomecar(contexto: Contexto, fontes: ReadonlyMap<string, FonteDeBusca>) {
  const { titular } = contexto;
  await tabelas(contexto).deleteFrom("search_entries").where("owner_id", "=", titular).execute();
  const abertos = await tabelas(contexto)
    .selectFrom("search_recents")
    .select(["entity_type", "entity_id"])
    .where("owner_id", "=", titular)
    .execute();
  for (const fonte of fontes.values()) {
    const ids = abertos
      .filter((linha) => linha.entity_type === fonte.tipo)
      .map((linha) => linha.entity_id as Id);
    const existem = new Set<string>((await fonte.ler(contexto, ids)).map(({ id }) => id));
    for (const id of ids) if (!existem.has(id)) await esquecer(contexto, fonte.tipo, id);
  }
  await tabelas(contexto)
    .updateTable("jobs")
    .set({ status: "canceled" })
    .where("owner_id", "=", titular)
    .where("kind", "=", "busca")
    .where("status", "=", "failed")
    .where(daMontagem)
    .execute();
}

export function trabalhoDoIndice(
  fontes: ReadonlyMap<string, FonteDeBusca>,
  ids: GeradorDeIds,
): Trabalho {
  const marcar = (contexto: Contexto, passo: string, tipo: string, depois: Id) =>
    agendar(contexto, {
      id: ids.novo(),
      modulo: "busca",
      tipo: `${passo}:${tipo}`,
      entidade: depois,
    });
  const pagina = (contexto: Contexto, fonte: FonteDeBusca, depois: Id) =>
    fonte.listar(contexto, depois === DO_COMECO ? null : depois, fonte.porPagina ?? POR_PAGINA);
  return {
    async gravar(contexto, { tipo, id }) {
      // Entre ler a fonte e gravar o índice, nenhum comando da pessoa se atravessa.
      await travarContadorDeMudancas(contexto);
      if (tipo === INDICE) {
        await recomecar(contexto, fontes);
        for (const fonte of fontes.keys()) await marcar(contexto, INDICE, fonte, DO_COMECO);
        return;
      }
      const [passo, deQual] = tipo.split(":");
      if (deQual) {
        const fonte = fontes.get(deQual);
        if (!fonte) return;
        const desta = await pagina(contexto, fonte, id);
        if (passo === LOTE) {
          await gravar(contexto, fonte.tipo, await fonte.ler(contexto, desta));
          return;
        }
        if (desta.length) await marcar(contexto, LOTE, fonte.tipo, id);
        if (desta.length === (fonte.porPagina ?? POR_PAGINA)) {
          await marcar(contexto, INDICE, fonte.tipo, desta[desta.length - 1] as Id);
        }
        return;
      }
      const fonte = fontes.get(tipo) ?? [...fontes.values()].find((f) => f.acompanhaTipo === tipo);
      if (!fonte || fonte.candidatos) return;
      const [item] = await fonte.ler(contexto, [id]);
      if (item) await gravar(contexto, fonte.tipo, [item]);
      else await esquecer(contexto, fonte.tipo, id);
    },
  };
}
