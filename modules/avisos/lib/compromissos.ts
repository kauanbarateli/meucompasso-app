/**
 * Os avisos de compromisso: um retrato dos próximos dois dias contra o que já está marcado. Roda
 * quando algo muda, na hora de tocar e, havendo compromisso adiante, uma vez por dia.
 */
import { createHash } from "node:crypto";
import type { Id } from "@app/base/identificadores";
import { type Instante, instante } from "@app/base/tempo";
import { agendar, type Canal, type Contexto } from "@app/servidor/modulo";
import { sql } from "kysely";
import { HORIZONTE_DE_COMPROMISSOS_MS, planejarCompromissos } from "../dominio.ts";
import type { CompromissoDaFonte } from "./fontes.ts";
import { avisosDoTitular, escolhasDoTitular, preferenciaDe } from "./leitura.ts";
import { acordarEm, type Meios } from "./meios.ts";
import { tabelas } from "./tabelas.ts";

/** A visita diária de quem tem compromisso adiante. Os outros tipos de trabalho são de mudança. */
export const OLHAR_ADIANTE = "compromissos_adiante";
export const OLHAR_AGORA = "compromissos";
const DIA = 86_400_000;

/** O identificador do aviso: o mesmo compromisso e ocorrência dão sempre o mesmo. */
export function itemDoCompromisso(chave: string): Id {
  const h = createHash("sha256").update(chave).digest("hex");
  // Formato de UUID versão 8: o resumo não é sorteio nem relógio.
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}` as Id;
}

const somar = (momento: Instante, ms: number) =>
  instante(new Date(Date.parse(momento) + ms).toISOString());

/** Devolve os avisos para os quais marcou a hora. */
export async function varrerCompromissos(
  contexto: Contexto,
  meios: Meios,
  canal: Canal,
): Promise<ReadonlySet<Id>> {
  const marcados = new Set<Id>();
  const fonte = meios.compromissos;
  if (!fonte) return marcados;
  const { agora, titular } = contexto;
  const preferencia = await preferenciaDe(contexto, fonte.tipo);
  const avisos = await avisosDoTitular(contexto, { tipo: fonte.tipo, desde: somar(agora, -DIA) });
  const lidos: readonly CompromissoDaFonte[] = preferencia.desligado
    ? []
    : await fonte.entre(contexto, agora, somar(agora, HORIZONTE_DE_COMPROMISSOS_MS));
  const escolhas = new Map(
    (await escolhasDoTitular(contexto, { tipo: fonte.tipo })).map((escolha) => [
      escolha.item as string,
      escolha.antecedencia,
    ]),
  );
  const plano = planejarCompromissos({
    compromissos: lidos.map(({ chave, inicio, proprio }) => {
      const escolhida = proprio ? escolhas.get(proprio) : undefined;
      const propria = escolhida === "padrao" ? undefined : escolhida;
      return {
        item: itemDoCompromisso(chave),
        inicio,
        antecedencia:
          propria === undefined
            ? preferencia.antecedencia
            : (propria as typeof preferencia.antecedencia | null),
      };
    }),
    avisos,
    preferencia,
    agora,
  });

  const mudanca = { changed_at: agora, changed_channel: canal };
  const doAviso = (item: string, marca: string) =>
    tabelas(contexto)
      .updateTable("notices")
      .where("owner_id", "=", titular)
      .where("item_id", "=", item)
      .where("mark", "=", marca);
  for (const { item, marca } of plano.cancelar) {
    await doAviso(item, marca)
      .set({ canceled: true, version: sql<number>`version + 1`, ...mudanca })
      .execute();
  }
  const horarios = new Map<Id, Instante>();
  for (const { item, marca, horario } of plano.marcar) {
    const linha = await doAviso(item, marca)
      .set({ canceled: false, due_at: horario, version: sql<number>`version + 1`, ...mudanca })
      .returning("id")
      .executeTakeFirst();
    if (linha) horarios.set(linha.id as Id, horario);
  }
  let criados = 0;
  for (const { item, marca, horario } of plano.criar) {
    const linha = await tabelas(contexto)
      .insertInto("notices")
      .values({
        owner_id: titular,
        id: meios.ids.novo(),
        item_type: fonte.tipo,
        item_id: item,
        mark: marca,
        due_at: horario,
        snoozed_until: null,
        rang_at: null,
        seen_at: null,
        created_at: agora,
        ...mudanca,
      })
      .onConflict((conflito) => conflito.columns(["owner_id", "item_id", "mark"]).doNothing())
      .returning("id")
      .executeTakeFirst();
    if (!linha) continue;
    criados += 1;
    horarios.set(linha.id as Id, horario);
  }
  for (const [aviso, horario] of horarios) {
    marcados.add(aviso);
    await acordarEm(contexto, meios, aviso, horario);
  }
  // Só números: título e hora de compromisso não vão para o registro.
  if (criados || plano.cancelar.length) {
    meios.registrar?.({
      evento: "avisos_de_compromisso",
      criados,
      cancelados: plano.cancelar.length,
    });
  }
  if (!preferencia.desligado && (await fonte.temAdiante(contexto))) {
    await marcarVisita(contexto, meios);
  }
  return marcados;
}

/**
 * A limpeza diária passa por cada pessoa: quem já tinha evento antes dos avisos, ou perdeu a
 * visita numa falha, entra na fila uma vez, sem trabalho por evento.
 */
export async function garantirVisita(contexto: Contexto, meios: Meios) {
  const fonte = meios.compromissos;
  if (!fonte || (await preferenciaDe(contexto, fonte.tipo)).desligado) return;
  if (!(await fonte.temAdiante(contexto))) return;
  const { banco, titular, agora } = contexto;
  const marcada = await banco
    .selectFrom("jobs")
    .select("id")
    .where("owner_id", "=", titular)
    .where("kind", "=", "avisos")
    .where("entity_type", "in", [OLHAR_AGORA, OLHAR_ADIANTE])
    .where("status", "=", "pending")
    .limit(1)
    .executeTakeFirst();
  if (marcada) return;
  await agendar(contexto, {
    id: meios.ids.novo(),
    modulo: "avisos",
    tipo: OLHAR_AGORA,
    entidade: titular,
    para: agora,
  });
}

/** Uma visita pendente por pessoa, e não uma por compromisso nem uma por mudança. */
async function marcarVisita(contexto: Contexto, { ids }: Meios) {
  const { banco, titular, agora } = contexto;
  const marcada = await banco
    .selectFrom("jobs")
    .select("id")
    .where("owner_id", "=", titular)
    .where("kind", "=", "avisos")
    .where("entity_type", "=", OLHAR_ADIANTE)
    .where("status", "=", "pending")
    .where("run_at", ">", agora)
    .limit(1)
    .executeTakeFirst();
  if (marcada) return;
  await agendar(contexto, {
    id: ids.novo(),
    modulo: "avisos",
    tipo: OLHAR_ADIANTE,
    entidade: titular,
    para: somar(agora, DIA),
  });
}
