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
import { palavrasDe } from "../dominio.ts";
import { tabelas } from "./tabelas.ts";

/** O trabalho que monta o índice do que já existia. A migração grava um por conta. */
const INDICE = "indice";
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
        words: palavrasGuardadas(item.titulo, item.texto),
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

export function trabalhoDoIndice(
  fontes: ReadonlyMap<string, FonteDeBusca>,
  ids: GeradorDeIds,
): Trabalho {
  const proximo = (contexto: Contexto, tipo: string, depois: Id) =>
    agendar(contexto, {
      id: ids.novo(),
      modulo: "busca",
      tipo: `${INDICE}:${tipo}`,
      entidade: depois,
    });
  return {
    async gravar(contexto, { tipo, id }) {
      // Entre ler a fonte e gravar o índice, nenhum comando da pessoa se atravessa.
      await travarContadorDeMudancas(contexto);
      if (tipo === INDICE) {
        for (const fonte of fontes.keys()) await proximo(contexto, fonte, DO_COMECO);
        return;
      }
      if (tipo.startsWith(`${INDICE}:`)) {
        const fonte = fontes.get(tipo.slice(INDICE.length + 1));
        if (!fonte) return;
        const pagina = await fonte.listar(contexto, id === DO_COMECO ? null : id, POR_PAGINA);
        await gravar(contexto, fonte.tipo, await fonte.ler(contexto, pagina));
        if (pagina.length === POR_PAGINA) {
          await proximo(contexto, fonte.tipo, pagina[pagina.length - 1] as Id);
        }
        return;
      }
      const fonte = fontes.get(tipo);
      if (!fonte) return;
      const [item] = await fonte.ler(contexto, [id]);
      if (item) await gravar(contexto, tipo, [item]);
      else await esquecer(contexto, tipo, id);
    },
  };
}
