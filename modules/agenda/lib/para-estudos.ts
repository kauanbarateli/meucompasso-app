/**
 * O que os planos de estudo leem e gravam na agenda (ADR 0124): os horários já tomados e as
 * sessões, que são compromissos próprios da categoria estudo. A agenda não conhece o plano.
 */
import type { Id } from "@app/base/identificadores";
import { type DiaCivil, intervaloDoDia, somarDias } from "@app/base/tempo";
import { eventosGoogleParaAgenda } from "@app/conexoes/servidor";
import {
  anotarNoDiario,
  type Canal,
  type Contexto,
  travarContadorDeMudancas,
} from "@app/servidor/modulo";
import { lerTarefasAbertas } from "@app/tarefas/servidor";
import {
  expandirSerie,
  horarioNoRelogio,
  type PeriodoOcupado,
  periodosOcupados,
  projetarIntervalo,
} from "../dominio.ts";
import { expandirEventosGoogle } from "./google-na-semana.ts";
import { temFusoIncompativel } from "./montagem.ts";
import {
  compromissosNaJanela,
  evento,
  excluirCompromissos,
  horariosDosCompromissos,
  identificadorOcupado,
} from "./persistencia.ts";
import { preencherTitulos } from "./titulos.ts";

export interface SessaoNaAgenda {
  id: Id;
  titulo: string;
  data: DiaCivil;
  /** Minutos desde a meia-noite, no relógio da conta. */
  inicio: number;
  minutos: number;
}

const relogio = (minuto: number) =>
  `${String(Math.floor(minuto / 60)).padStart(2, "0")}:${String(minuto % 60).padStart(2, "0")}`;

/**
 * O que já está tomado de `de` até antes de `ate`: compromissos e reservas próprios e os do
 * Google, menos o convite recusado. Dia inteiro não toma hora, e o filtro da tela não libera nada.
 */
export async function horariosOcupados(
  contexto: Contexto,
  de: DiaCivil,
  ate: DiaCivil,
  semEventos: ReadonlySet<string> = new Set(),
): Promise<PeriodoOcupado[]> {
  // Um dia antes, para o que atravessa a meia-noite.
  const primeiro = somarDias(de, -1);
  const linhas = await compromissosNaJanela(contexto, somarDias(primeiro, -4), somarDias(ate, 4));
  const eventos = await preencherTitulos(contexto, linhas);
  const abertas = await lerTarefasAbertas(
    contexto,
    eventos.flatMap(({ task_id }) => (task_id ? [task_id] : [])),
  );
  const vivos = eventos.filter(
    (item) =>
      !semEventos.has(item.id) &&
      (!item.task_id || abertas.has(item.task_id)) &&
      !temFusoIncompativel(item),
  );
  const externos = await eventosGoogleParaAgenda(contexto, {
    desde: intervaloDoDia(primeiro, contexto.fuso).inicio,
    ate: intervaloDoDia(ate, contexto.fuso).inicio,
    expandir: expandirSerie,
    paraOcupacao: true,
  });
  const tomados: { starts_at: string; ends_at: string }[] = [];
  for (let dia = primeiro; dia < ate; dia = somarDias(dia, 7)) {
    const { occurrences } = projetarIntervalo(
      vivos,
      dia,
      contexto.fuso,
      undefined,
      Number.POSITIVE_INFINITY,
    );
    const google = expandirEventosGoogle(externos, dia, contexto.fuso);
    tomados.push(
      ...occurrences.filter(({ schedule }) => schedule.time !== null),
      ...google.externos.filter(
        ({ schedule, external }) => schedule.time !== null && external.response !== "recusado",
      ),
    );
  }
  return periodosOcupados(tomados, contexto.fuso, de, ate);
}

/** Grava as sessões como compromissos de estudo e as conta no diário. */
export async function criarSessoesDeEstudo(
  contexto: Contexto,
  sessoes: readonly SessaoNaAgenda[],
  canal: Canal,
) {
  if (!sessoes.length) return;
  await travarContadorDeMudancas(contexto);
  for (const { id, titulo, data, inicio, minutos } of sessoes) {
    await evento.inserir(contexto, id, {
      versao: 1,
      agora: contexto.agora,
      canal,
      campos: {
        title: titulo,
        category: "study",
        location: "",
        description: "",
        quando: {
          schedule: {
            date: data,
            time: relogio(inicio),
            time_zone: contexto.fuso,
            duration_minutes: minutos,
          },
          recurrence: null,
        },
      },
    });
  }
  await anotarNoDiario(
    contexto,
    sessoes.map(({ id }) => ({ tipo: evento.tipo, id, versao: 1 })),
  );
}

export async function retirarSessoesDeEstudo(contexto: Contexto, ids: readonly Id[], canal: Canal) {
  if (!ids.length) return;
  await travarContadorDeMudancas(contexto);
  const saidos = await excluirCompromissos(contexto, ids, { agora: contexto.agora, canal });
  await anotarNoDiario(
    contexto,
    saidos.map(({ id, version }) => ({ tipo: evento.tipo, id, versao: version })),
  );
}

/**
 * Onde cada sessão está agora, no relógio da conta: a pessoa pode tê-la movido. A excluída não
 * volta, nem a que virou compromisso de dia inteiro.
 */
export async function sessoesNaAgenda(contexto: Contexto, ids: readonly Id[]) {
  const lidas = new Map<Id, NonNullable<ReturnType<typeof horarioNoRelogio>>>();
  for (const { id, definition } of await horariosDosCompromissos(contexto, ids)) {
    const lido = horarioNoRelogio(definition.schedule, contexto.fuso);
    if (lido) lidas.set(id, lido);
  }
  return lidas;
}

/** Se algum destes identificadores já é de um compromisso, excluído ou não. */
export async function haSessaoGravada(contexto: Contexto, ids: readonly Id[]) {
  for (const id of ids) if (await identificadorOcupado(contexto, id)) return true;
  return false;
}
