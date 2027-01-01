/** Como o caminho de comandos lê e grava um hábito, com os dias que dá para marcar. */
import type { Id } from "@app/base/identificadores";
import { type DiaCivil, diaCivilDe, instante, somarDias } from "@app/base/tempo";
import type { Campos, Contexto, Entidade, Impedimento } from "@app/servidor/modulo";
import { sql } from "kysely";
import { campoDoDia, diaDoCampo } from "../contrato.ts";
import {
  diasEm,
  type HabitoGuardado,
  type IconeDoHabito,
  metaEm,
  type Parada,
  quantosDias,
  segundaDaSemana,
  semanaAplicavel,
  situacaoDoDia,
} from "../dominio.ts";
import { habitosDoTitular } from "./leitura.ts";
import { MOTIVOS, tabelas } from "./tabelas.ts";

const hojeDe = ({ agora, fuso }: Contexto) => diaCivilDe(agora, fuso);
const aberta = (habito: HabitoGuardado, motivo: Parada["motivo"]) =>
  habito.paradas.some((parada) => parada.motivo === motivo && parada.ate === null);

/**
 * Um campo por dia que a pessoa pode ter visto: da semana da estreia até hoje, e toda marca já
 * gravada, mesmo a que ficou no futuro porque a conta mudou de fuso. O parado vale "paused". O
 * futuro e o anterior ao hábito sem marca não têm campo. Quem recusa a marca nova é o impedimento.
 */
function diasDe(habito: HabitoGuardado, hoje: DiaCivil) {
  const comMarcas = { ...habito, marcas: new Set(habito.marcas) };
  const campos: Record<string, boolean | "paused"> = {};
  for (let dia = segundaDaSemana(habito.inicio); dia <= hoje; dia = somarDias(dia, 1)) {
    const situacao = situacaoDoDia(comMarcas, dia, hoje);
    campos[campoDoDia(dia)] = situacao === "pausado" ? "paused" : situacao === "marcado";
  }
  // Toda marca gravada se compara, também a que ficou no futuro quando a conta mudou de fuso.
  for (const dia of habito.marcas) campos[campoDoDia(dia)] = true;
  return campos;
}

const SEM_MARCA = {
  pausado: "Este dia está pausado e não recebe marca.",
  futuro: "Este dia ainda não chegou.",
  antes: "Este dia é anterior ao hábito.",
} as const;

/**
 * Só dia livre recebe marca nova, mesmo que o comando tenha visto outra situação. Tirar uma marca
 * continua permitido, e marcar o que já está marcado não muda nada.
 */
export async function impedimentoDaMarca(
  contexto: Contexto,
  id: Id,
  campos: Campos,
): Promise<Impedimento | null> {
  const [habito] = await habitosDoTitular(contexto, id);
  if (!habito) return null;
  const comMarcas = { ...habito, marcas: new Set(habito.marcas) };
  for (const [campo, marcado] of Object.entries(campos)) {
    if (marcado !== true) continue;
    const situacao = situacaoDoDia(comMarcas, diaDoCampo(campo), hojeDe(contexto));
    if (situacao === "livre" || situacao === "marcado") continue;
    return { code: "dia_sem_marca", message: SEM_MARCA[situacao] };
  }
  return null;
}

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

interface MetaNova {
  vezes: number;
  escolhidos: number;
}

/**
 * A meta que um pedido pede, sobre a que vale hoje. Com dias escolhidos, o número é o de dias. Só
 * o número, sem os dias, vem de quem não os conhece ou escolheu "vezes por semana": os dias saem.
 */
function metaPedida(campos: Campos, atual: MetaNova): MetaNova {
  const { weekly_target, week_days } = campos as { weekly_target?: number; week_days?: number };
  const escolhidos = week_days ?? (weekly_target === undefined ? atual.escolhidos : 0);
  return {
    vezes: escolhidos ? quantosDias(escolhidos) : (weekly_target ?? atual.vezes),
    escolhidos,
  };
}

async function mudarMeta(contexto: Contexto, id: Id, meta: MetaNova, inicio: DiaCivil) {
  const valores = { weekly_target: meta.vezes, week_days: meta.escolhidos };
  await tabelas(contexto)
    .insertInto("habit_goals")
    .values({
      owner_id: contexto.titular,
      habit_id: id,
      // A semana corrente inteira já conta com a meta nova; as passadas ficam como estavam.
      effective_from: semanaAplicavel(inicio, hojeDe(contexto)),
      ...valores,
    })
    .onConflict((conflito) =>
      conflito.columns(["owner_id", "habit_id", "effective_from"]).doUpdateSet({
        ...valores,
        version: sql`habit_goals.version + 1`,
      }),
    )
    .execute();
}

async function parar(contexto: Contexto, id: Id, motivo: Parada["motivo"], parado: boolean) {
  const banco = tabelas(contexto);
  const hoje = hojeDe(contexto);
  const reason = MOTIVOS[motivo];
  const doPeriodo = { owner_id: contexto.titular, habit_id: id, reason };
  if (parado) {
    await banco
      .insertInto("habit_pauses")
      .values({ ...doPeriodo, starts_on: hoje, resumes_on: null })
      // Já parado por este motivo: o período aberto continua.
      .onConflict((conflito) => conflito.doNothing())
      .execute();
    return;
  }
  // Parar e voltar no mesmo dia não deixa período.
  await banco
    .deleteFrom("habit_pauses")
    .where((e) => e.and(doPeriodo))
    .where("resumes_on", "is", null)
    .where("starts_on", ">=", hoje)
    .execute();
  await banco
    .updateTable("habit_pauses")
    .set({ resumes_on: hoje, version: sql`version + 1` })
    .where((e) => e.and(doPeriodo))
    .where("resumes_on", "is", null)
    .execute();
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
      campos: {
        name: lido.nome,
        icon: lido.icone,
        weekly_target: metaEm(lido, hoje),
        week_days: diasEm(lido, hoje),
        paused: aberta(lido, "pausa"),
        archived: aberta(lido, "arquivo"),
        ...diasDe(lido, hoje),
      },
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
    const meta = metaPedida(campos, { vezes: 0, escolhidos: 0 });
    await mudarMeta(contexto, id, meta, hojeDe(contexto));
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
    if (weekly_target !== undefined || week_days !== undefined) {
      const [lido] = await habitosDoTitular(contexto, id);
      if (lido) {
        const hoje = hojeDe(contexto);
        const atual = { vezes: metaEm(lido, hoje), escolhidos: diasEm(lido, hoje) };
        await mudarMeta(contexto, id, metaPedida(campos, atual), lido.inicio);
      }
    }
    if (paused !== undefined) await parar(contexto, id, "pausa", paused === true);
    if (archived !== undefined) await parar(contexto, id, "arquivo", archived === true);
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
