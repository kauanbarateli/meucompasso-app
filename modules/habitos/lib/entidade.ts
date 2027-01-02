/** Como o caminho de comandos lê e grava um hábito, com os dias que dá para marcar. */
import type { Id } from "@app/base/identificadores";
import { diaCivilDe, instante } from "@app/base/tempo";
import type { Campos, Contexto, Entidade, Impedimento } from "@app/servidor/modulo";
import { sql } from "kysely";
import { camposDosDias, diaDoCampo } from "../contrato.ts";
import {
  estadoDoHabito,
  type IconeDoHabito,
  type Meta,
  metaPedida,
  mudancaDeParada,
  type Parada,
  recusaDaMarca,
} from "../dominio.ts";
import { habitosDoTitular } from "./leitura.ts";
import { MOTIVOS, tabelas } from "./tabelas.ts";

const hojeDe = ({ agora, fuso }: Contexto) => diaCivilDe(agora, fuso);

export async function impedimentoDaMarca(
  contexto: Contexto,
  id: Id,
  campos: Campos,
): Promise<Impedimento | null> {
  const [habito] = await habitosDoTitular(contexto, id);
  if (!habito) return null;
  const dias = Object.entries(campos).flatMap(([campo, marcado]) =>
    marcado === true ? [diaDoCampo(campo)] : [],
  );
  return recusaDaMarca(habito, dias, hojeDe(contexto));
}

/** O que um comando pode pedir sobre a meta, já conferido pelo formato. */
type PedidoDeMeta = { weekly_target?: number; week_days?: number };

async function marcarOuDesmarcar(contexto: Contexto, id: Id, campo: string, marcado: unknown) {
  const banco = tabelas(contexto);
  const dia = diaDoCampo(campo);
  if (marcado !== true) {
    await banco
      .deleteFrom("habit_marks")
      .where("owner_id", "=", contexto.titular)
      .where("habit_id", "=", id)
      .where("marked_on", "=", dia)
      .execute();
    return;
  }
  await banco
    .insertInto("habit_marks")
    .values({
      owner_id: contexto.titular,
      habit_id: id,
      marked_on: dia,
      created_at: contexto.agora,
    })
    // Uma marca por dia: a segunda, de outra aba ou de outro aparelho, não faz nada.
    .onConflict((conflito) => conflito.doNothing())
    .execute();
}

/** Uma meta por semana: a segunda mudança na mesma semana substitui a primeira. */
async function mudarMeta(contexto: Contexto, id: Id, meta: Meta & { escolhidos: number }) {
  const valores = { weekly_target: meta.vezes, week_days: meta.escolhidos };
  await tabelas(contexto)
    .insertInto("habit_goals")
    .values({ owner_id: contexto.titular, habit_id: id, effective_from: meta.desde, ...valores })
    .onConflict((conflito) =>
      conflito.columns(["owner_id", "habit_id", "effective_from"]).doUpdateSet({
        ...valores,
        version: sql`habit_goals.version + 1`,
      }),
    )
    .execute();
}

async function parar(
  contexto: Contexto,
  id: Id,
  paradas: readonly Parada[],
  motivo: Parada["motivo"],
  parado: boolean,
) {
  const banco = tabelas(contexto);
  const hoje = hojeDe(contexto);
  const doPeriodo = { owner_id: contexto.titular, habit_id: id, reason: MOTIVOS[motivo] };
  const { abre, apaga, encerra } = mudancaDeParada(paradas, motivo, parado, hoje);
  if (abre) {
    await banco
      .insertInto("habit_pauses")
      .values({ ...doPeriodo, starts_on: hoje, resumes_on: null })
      // Dois pedidos ao mesmo tempo: o período aberto continua.
      .onConflict((conflito) => conflito.doNothing())
      .execute();
  }
  if (apaga.length) {
    await banco
      .deleteFrom("habit_pauses")
      .where((e) => e.and(doPeriodo))
      .where("resumes_on", "is", null)
      .where("starts_on", "in", apaga)
      .execute();
  }
  if (encerra.length) {
    await banco
      .updateTable("habit_pauses")
      .set({ resumes_on: hoje, version: sql`version + 1` })
      .where((e) => e.and(doPeriodo))
      .where("resumes_on", "is", null)
      .where("starts_on", "in", encerra)
      .execute();
  }
}

export const habito: Entidade = {
  tipo: "habito",
  async ler(contexto, id) {
    const [lido] = await habitosDoTitular(contexto, id);
    if (!lido) return null;
    const hoje = hojeDe(contexto);
    const { changed_at, changed_channel } = await tabelas(contexto)
      .selectFrom("habits")
      .select(["changed_at", "changed_channel"])
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    return {
      versao: lido.version,
      campos: { ...estadoDoHabito(lido, hoje), ...camposDosDias(lido, hoje) },
      alteradoEm: instante(new Date(changed_at).toISOString()),
      canal: changed_channel,
    };
  },
  async inserir(contexto, id, { versao, campos, agora, canal }) {
    const { name, icon } = campos as { name: string; icon: IconeDoHabito };
    await tabelas(contexto)
      .insertInto("habits")
      .values({
        owner_id: contexto.titular,
        id,
        version: versao,
        name,
        icon,
        started_on: hojeDe(contexto),
        created_at: agora,
        changed_at: agora,
        changed_channel: canal,
      })
      .execute();
    const hoje = hojeDe(contexto);
    const semMeta = { inicio: hoje, metas: [] };
    await mudarMeta(contexto, id, metaPedida(campos as PedidoDeMeta, semMeta, hoje));
  },
  async atualizar(contexto, id, { versao, campos, agora, canal }) {
    const { name, icon, weekly_target, week_days, paused, archived, ...dias } = campos;
    await tabelas(contexto)
      .updateTable("habits")
      .set({
        ...(name !== undefined && { name: name as string }),
        ...(icon !== undefined && { icon: icon as IconeDoHabito }),
        version: versao,
        changed_at: agora,
        changed_channel: canal,
      })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
    const mudaMeta = weekly_target !== undefined || week_days !== undefined;
    if (mudaMeta || paused !== undefined || archived !== undefined) {
      const [lido] = await habitosDoTitular(contexto, id);
      if (lido) {
        if (mudaMeta) {
          const meta = metaPedida(campos as PedidoDeMeta, lido, hojeDe(contexto));
          await mudarMeta(contexto, id, meta);
        }
        if (paused !== undefined) {
          await parar(contexto, id, lido.paradas, "pausa", paused === true);
        }
        if (archived !== undefined) {
          await parar(contexto, id, lido.paradas, "arquivo", archived === true);
        }
      }
    }
    for (const [campo, marcado] of Object.entries(dias)) {
      await marcarOuDesmarcar(contexto, id, campo, marcado);
    }
  },
  async remover(contexto, id) {
    const banco = tabelas(contexto);
    // As filhas primeiro: nenhuma chave apaga em cascata.
    for (const tabela of [
      "habit_contributions",
      "habit_marks",
      "habit_goals",
      "habit_pauses",
    ] as const) {
      await banco
        .deleteFrom(tabela)
        .where("owner_id", "=", contexto.titular)
        .where("habit_id", "=", id)
        .execute();
    }
    await banco
      .deleteFrom("habits")
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
};
