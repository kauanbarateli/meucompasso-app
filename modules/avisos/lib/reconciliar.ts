/** Põe os avisos de um item de acordo com o estado de agora e marca quando a fila deve olhar. */
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import type { Instante } from "@app/base/tempo";
import { agendar, type Canal, type Contexto } from "@app/servidor/modulo";
import { sql } from "kysely";
import { planejar } from "../dominio.ts";
import type { FonteDeAvisos } from "./fontes.ts";
import { avisosDoTitular, escolhasDoTitular, preferenciaDe } from "./leitura.ts";
import { tabelas } from "./tabelas.ts";

export interface Meios {
  fontes: ReadonlyMap<string, FonteDeAvisos>;
  ids: GeradorDeIds;
}

/** A fila olha o aviso naquela hora e relê tudo: o trabalho só leva o identificador. */
export const acordarEm = (contexto: Contexto, { ids }: Meios, aviso: Id, para: Instante) =>
  agendar(contexto, { id: ids.novo(), modulo: "avisos", tipo: "aviso", entidade: aviso, para });

/** Devolve os avisos para os quais já marcou a hora. */
export async function reconciliar(
  contexto: Contexto,
  meios: Meios,
  tipo: string,
  item: Id,
  canal: Canal,
): Promise<ReadonlySet<Id>> {
  const marcados = new Set<Id>();
  const fonte = meios.fontes.get(tipo);
  if (!fonte) return marcados;
  const avisos = await avisosDoTitular(contexto, { item });
  const escolha = fonte.escolha
    ? await fonte.escolha(contexto, item)
    : (await escolhasDoTitular(contexto, { item }))[0];
  if (!escolha && !avisos.length) return marcados;

  const plano = planejar({
    item: await fonte.ler(contexto, item),
    escolha: escolha ?? null,
    preferencia: await preferenciaDe(contexto, tipo),
    avisos,
    fuso: contexto.fuso,
    agora: contexto.agora,
  });
  const mudanca = { changed_at: contexto.agora, changed_channel: canal };
  const doItem = () =>
    tabelas(contexto)
      .updateTable("notices")
      .where("owner_id", "=", contexto.titular)
      .where("item_id", "=", item);

  if (plano.cancelar.length) {
    await doItem()
      .set({ canceled: true, version: sql<number>`version + 1`, ...mudanca })
      .where("mark", "in", plano.cancelar)
      .execute();
  }
  for (const { marca, horario } of plano.marcar) {
    const linha = await doItem()
      .set({ canceled: false, due_at: horario, version: sql<number>`version + 1`, ...mudanca })
      .where("mark", "=", marca)
      .returning("id")
      .executeTakeFirst();
    if (linha) marcados.add(linha.id as Id);
  }
  if (plano.criar) {
    const linha = await tabelas(contexto)
      .insertInto("notices")
      .values({
        owner_id: contexto.titular,
        id: meios.ids.novo(),
        item_type: tipo,
        item_id: item,
        mark: plano.criar.marca,
        due_at: plano.criar.horario,
        snoozed_until: null,
        rang_at: null,
        seen_at: null,
        created_at: contexto.agora,
        ...mudanca,
      })
      // A mesma ocorrência nunca gera dois registros, mesmo com duas entregas ao mesmo tempo.
      .onConflict((conflito) => conflito.columns(["owner_id", "item_id", "mark"]).doNothing())
      .returning("id")
      .executeTakeFirst();
    if (linha) marcados.add(linha.id as Id);
  }
  for (const aviso of await avisosDoTitular(contexto, { item, pendentes: true })) {
    if (marcados.has(aviso.id))
      await acordarEm(contexto, meios, aviso.id, aviso.adiadoAte ?? aviso.horario);
  }
  return marcados;
}
