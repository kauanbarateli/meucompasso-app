/**
 * O que apaga versões de nota fica à parte: a escolha usa a entidade da nota, e a saída da nota
 * usa isto, sem um arquivo importar o outro em volta.
 */
import type { Id } from "@app/base/identificadores";
import type { Contexto, RegistroMudado } from "@app/servidor/modulo";
import { sql } from "kysely";
import { tabelas } from "./tabelas.ts";

export const TIPO_DA_VERSAO = "versao_de_nota";

/**
 * Apaga de vez as versões das notas que vão sair, e o que sobrou de escolhas feitas antes do
 * prazo. Devolve o que saiu, para o diário da cópia.
 */
export async function apagarVersoes(
  contexto: Contexto,
  quais: { notas: readonly Id[] } | { escolhidasAntesDe: string },
): Promise<RegistroMudado[]> {
  if ("notas" in quais && !quais.notas.length) return [];
  let apagar = tabelas(contexto)
    .deleteFrom("note_versions")
    .where("owner_id", "=", contexto.titular);
  apagar =
    "notas" in quais
      ? apagar.where("note_id", "in", quais.notas)
      : apagar.where("resolved_at", "<", sql<Date>`${quais.escolhidasAntesDe}`);
  const linhas = await apagar.returning(["id", "version"]).execute();
  return linhas.map((linha) => ({
    tipo: TIPO_DA_VERSAO,
    id: linha.id as Id,
    versao: linha.version,
  }));
}
