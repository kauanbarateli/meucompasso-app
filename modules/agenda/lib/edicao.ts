import {
  type DiaCivil,
  diaCivil,
  type Fuso,
  instanteDaParede,
  paredeDe,
  somarDias,
} from "@app/base/tempo";
import type { Comando } from "@app/cliente/dados";
import type { z } from "zod";
import {
  novoEvento,
  type respostaDetalheDaReserva,
  type respostaDetalheDoEvento,
} from "../contrato.ts";
import {
  type Categoria,
  type Compromisso,
  deslocarRepeticao,
  type Horario,
  mesmoHorario,
  ocorreEm,
  type Quando,
  quandoDoEvento,
  type Repeticao,
} from "../dominio.ts";
import { escreverHora, type HorarioDaSemana, type PosicaoNaSemana } from "./semana.ts";

export type EventoLido = z.infer<typeof respostaDetalheDoEvento>;
export type ReservaLida = z.infer<typeof respostaDetalheDaReserva>;
export type JanelaAberta = { acionador: HTMLElement } & (
  | { modo: "nova"; posicao: PosicaoNaSemana }
  | { modo: "editar"; ocorrencia: HorarioDaSemana }
  | { modo: "mover"; ocorrencia: HorarioDaSemana; posicao: PosicaoNaSemana }
);
export type Escopo = "one" | "all";
export type Acao = "salvar" | "excluir";

export const duracoes = Array.from({ length: 8 }, (_, indice) => (indice + 1) * 15);

export interface Rascunho {
  tipo: "evento" | "reserva";
  tarefa: string;
  title: string;
  location: string;
  description: string;
  category: Categoria;
  date: string;
  time: string;
  duracao: string;
  minutos: string;
  diaInteiro: boolean;
  repeticao: "" | "daily" | "weekly" | "monthly";
  dias: number[] | null;
  ate: string | null;
  repeticaoInicial: { data: DiaCivil; regra: Repeticao } | null;
}

export const comparar = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function ocorrenciaAindaExiste(
  evento: EventoLido["definition"],
  ocorrencia: HorarioDaSemana,
) {
  if (evento.recurrence && !ocorreEm(evento, ocorrencia.original_date)) return false;
  return !evento.exceptions.some(
    (excecao) => excecao.original_date === ocorrencia.original_date && excecao.replacement === null,
  );
}

export function dadosDaOcorrencia(ocorrencia: HorarioDaSemana, evento: EventoLido): Compromisso {
  const { definition } = evento;
  const excecao = definition.exceptions.find(
    (item) => item.original_date === ocorrencia.original_date,
  );
  const substituto = excecao?.replacement;
  const dados = substituto ?? definition;
  return {
    title: dados.title,
    category: dados.category,
    location: dados.location ?? definition.location ?? "",
    description: dados.description ?? definition.description ?? "",
    schedule: {
      ...dados.schedule,
      date: substituto || !definition.recurrence ? dados.schedule.date : ocorrencia.original_date,
    },
  };
}

export function rascunhoDaJanela(
  janela: JanelaAberta,
  evento?: EventoLido,
  reserva?: ReservaLida,
): Rascunho {
  const compromisso = janela.modo === "nova" ? undefined : janela.ocorrencia;
  const atual = compromisso && evento ? dadosDaOcorrencia(compromisso, evento) : undefined;
  const horario =
    janela.modo === "mover" ? janela.ocorrencia.schedule : (reserva?.schedule ?? atual?.schedule);
  const regra = evento?.definition.recurrence;
  const minutos = horario?.duration_minutes ?? 30;
  const date = horario?.date ?? (janela.modo === "nova" ? janela.posicao.dia : "");
  return {
    tipo: reserva ? "reserva" : "evento",
    tarefa: reserva?.task_id ?? "",
    title: reserva?.title ?? atual?.title ?? "",
    location: atual?.location ?? "",
    description: atual?.description ?? "",
    category: atual?.category ?? "work",
    date,
    time: horario?.time ?? (janela.modo === "nova" ? escreverHora(janela.posicao.minuto) : "08:00"),
    duracao: duracoes.includes(minutos) ? String(minutos) : "custom",
    minutos: String(minutos),
    diaInteiro: horario?.time === null,
    repeticao: regra?.frequency ?? "",
    dias: null,
    ate: null,
    repeticaoInicial: regra && horario ? { data: horario.date, regra } : null,
  };
}

export function horarioDoRascunho(rascunho: Rascunho, time_zone: Fuso) {
  const { date, time, diaInteiro, duracao } = rascunho;
  return {
    date,
    time_zone,
    time: diaInteiro ? null : time,
    duration_minutes: diaInteiro ? null : Number(duracao === "custom" ? rascunho.minutos : duracao),
  };
}

function repeticaoDeslocada({ repeticaoInicial, date }: Rascunho) {
  if (!repeticaoInicial) return null;
  const { data, regra } = repeticaoInicial;
  try {
    return deslocarRepeticao(
      { schedule: { date: data }, recurrence: { ...regra, until: null } },
      diaCivil(date),
    );
  } catch {
    return regra;
  }
}

export function diasDoRascunho(rascunho: Rascunho): readonly number[] {
  if (rascunho.dias) return rascunho.dias;
  const regra = repeticaoDeslocada(rascunho);
  if (regra?.frequency === "weekly") return regra.weekdays;
  const dia = new Date(`${rascunho.date}T00:00:00Z`).getUTCDay();
  return Number.isNaN(dia) ? [] : [dia];
}

export function terminoDoRascunho(rascunho: Rascunho) {
  return rascunho.ate ?? rascunho.repeticaoInicial?.regra.until ?? "";
}

export function lerEvento(rascunho: Rascunho, zona: Fuso) {
  const { title, location, description, category, repeticao } = rascunho;
  return novoEvento.safeParse({
    title: title.trim(),
    location,
    description,
    category,
    quando: {
      schedule: horarioDoRascunho(rascunho, zona),
      recurrence: repeticao
        ? {
            frequency: repeticao,
            until: terminoDoRascunho(rascunho) || null,
            ...(repeticao === "weekly" && { weekdays: diasDoRascunho(rascunho) }),
          }
        : null,
    },
  });
}

type EventoValido = z.infer<typeof novoEvento>;

export function criarComandoDeEvento(id: string, novo: EventoValido): Comando {
  return {
    command: "criarEvento",
    entity_id: id,
    observed_version: null,
    changes: Object.fromEntries(Object.entries(novo).map(([campo, next]) => [campo, { next }])),
  };
}

function mudancaDaExcecao(
  evento: EventoLido,
  ocorrencia: HorarioDaSemana,
  next: { replacement: Compromisso | null } | null,
): Comando {
  const antes = evento.definition.exceptions.find(
    (item) => item.original_date === ocorrencia.original_date,
  );
  const quando = quandoDoEvento(evento.definition);
  const chave = `exception_${ocorrencia.original_date.replaceAll("-", "_")}`;
  return {
    command: "editarOcorrencia",
    entity_id: ocorrencia.event_id,
    observed_version: evento.version,
    changes: {
      quando: { seen: quando, next: quando },
      [chave]: { seen: antes ? { replacement: antes.replacement } : null, next },
    },
  };
}

/** O intervalo mostrado na grade é uma condição, mesmo quando o detalhe veio de outra versão. */
export function horarioVisto(ocorrencia: HorarioDaSemana) {
  const { original_date, schedule } = ocorrencia;
  return { seen: null, next: { original_date, schedule } };
}

function mesComDia(mes: number, dia: string): DiaCivil | null {
  const ano = Math.floor(mes / 12);
  const numero = (mes % 12) + 1;
  try {
    return diaCivil(`${String(ano).padStart(4, "0")}-${String(numero).padStart(2, "0")}-${dia}`);
  } catch {
    return null;
  }
}

function numeroDoMes(dia: DiaCivil) {
  return Number(dia.slice(0, 4)) * 12 + Number(dia.slice(5, 7)) - 1;
}

function inicioMensal(inicio: DiaCivil, vista: DiaCivil, destino: DiaCivil) {
  const mesDoInicio = numeroDoMes(inicio);
  const mesDoDestino = numeroDoMes(destino);
  const candidato = mesDoInicio + mesDoDestino - numeroDoMes(vista);
  for (let mes = Math.max(candidato, mesDoInicio); mes <= mesDoDestino; mes++) {
    const data = mesComDia(mes, destino.slice(8));
    if (data && data >= inicio) return data;
  }
  return destino;
}

function reagendarSerie(base: Quando, original: Horario, quando: EventoValido["quando"]) {
  const { recurrence, schedule } = quando;
  if (!recurrence) return quando;
  const inicio = base.schedule.date;
  const destino = schedule.date;
  if (destino < inicio || (recurrence.until && destino > recurrence.until))
    throw new RangeError("Escolha uma data dentro do período da série.");
  const mesmoDia = mesmoHorario(schedule, original);
  if (mesmoDia && comparar(base.recurrence, recurrence) && ocorreEm(base, destino)) {
    return { schedule: base.schedule, recurrence };
  }

  let date: DiaCivil;
  if (recurrence.frequency === "monthly") {
    date = inicioMensal(inicio, original.date, destino);
  } else {
    const dias = (Date.parse(destino) - Date.parse(original.date)) / 86_400_000;
    const limite = (Date.parse(destino) - Date.parse(inicio)) / 86_400_000;
    date = somarDias(inicio, Math.max(0, Math.min(dias, limite)));
    if (recurrence.frequency === "weekly") {
      if (!ocorreEm({ schedule: { ...schedule, date }, recurrence }, destino))
        throw new RangeError("Inclua na repetição o dia da semana da data escolhida.");
      while (!ocorreEm({ schedule: { ...schedule, date }, recurrence }, date))
        date = somarDias(date, 1);
    }
  }
  return { schedule: { ...schedule, date }, recurrence };
}

export function editarComandoDeEvento(
  evento: EventoLido,
  ocorrencia: HorarioDaSemana,
  novo: EventoValido,
  escopo: Escopo,
  acao: "editar" | "mover",
): Comando {
  const { quando, ...texto } = novo;
  const base = evento.definition;
  const original = dadosDaOcorrencia(ocorrencia, evento);
  const moveu = acao === "mover" && !mesmoHorario(quando.schedule, ocorrencia.schedule);
  if (base.recurrence && escopo === "one") {
    const { location, description, ...demais } = texto;
    const previa = base.exceptions.find(
      (item) => item.original_date === ocorrencia.original_date,
    )?.replacement;
    const localEnviado = location === original.location ? previa?.location : location;
    const descricaoEnviada =
      description === original.description ? previa?.description : description;
    const comando = mudancaDaExcecao(evento, ocorrencia, {
      replacement: {
        ...demais,
        schedule: quando.schedule,
        ...(localEnviado !== undefined && { location: localEnviado }),
        ...(descricaoEnviada !== undefined && { description: descricaoEnviada }),
      },
    });
    return {
      ...comando,
      changes: { ...comando.changes, ocorrencia_vista: horarioVisto(ocorrencia) },
    };
  }

  const vistos = quandoDoEvento(
    moveu && !base.recurrence ? { ...base, schedule: ocorrencia.schedule } : base,
  );
  const alterouHorario =
    !mesmoHorario(quando.schedule, acao === "mover" ? ocorrencia.schedule : original.schedule) ||
    !comparar(quando.recurrence, base.recurrence);
  const ocorrenciaAlterada =
    Boolean(base.recurrence) &&
    (!ocorreEm(base, ocorrencia.original_date) ||
      base.exceptions.some(
        (item) => item.original_date === ocorrencia.original_date && !item.replacement,
      ) ||
      !mesmoHorario(original.schedule, ocorrencia.schedule));
  const proximos = quandoDoEvento(
    !alterouHorario || ocorrenciaAlterada
      ? vistos
      : base.recurrence && quando.recurrence
        ? quando.schedule.date ===
            (acao === "mover" ? ocorrencia.schedule.date : original.schedule.date) &&
          comparar(quando.recurrence, base.recurrence)
          ? { ...quando, schedule: { ...quando.schedule, date: base.schedule.date } }
          : reagendarSerie(base, acao === "mover" ? ocorrencia.schedule : original.schedule, quando)
        : quando,
  );
  const changes: Comando["changes"] = {};
  for (const campo of ["title", "location", "description", "category"] as const) {
    if (texto[campo] !== (original[campo] ?? "")) {
      changes[campo] = { seen: base[campo] ?? "", next: texto[campo] };
    }
  }
  if (
    moveu ||
    !mesmoHorario(vistos.schedule, proximos.schedule) ||
    !comparar(vistos.recurrence, proximos.recurrence)
  )
    changes.quando = { seen: vistos, next: proximos };
  if (moveu || base.recurrence) changes.ocorrencia_vista = horarioVisto(ocorrencia);
  if (changes.quando || base.recurrence) {
    changes.exceptions_version = { seen: evento.exceptions_version, next: null };
  }
  return {
    command: "editarEvento",
    entity_id: ocorrencia.event_id,
    observed_version: evento.version,
    changes,
  };
}

export function excluirComando(
  ocorrencia: HorarioDaSemana,
  versao: number,
  evento: EventoLido | undefined,
  escopo: Escopo,
) {
  if (evento?.definition.recurrence && escopo === "one") {
    const comando = mudancaDaExcecao(evento, ocorrencia, { replacement: null });
    const chave = `exception_${ocorrencia.original_date.replaceAll("-", "_")}`;
    return {
      comando,
      desfazer: (versao: number): Comando => ({
        ...comando,
        observed_version: versao,
        changes: {
          ...comando.changes,
          [chave]: { seen: { replacement: null }, next: comando.changes[chave]?.seen ?? null },
        },
      }),
    };
  }
  const tipo = ocorrencia.task_id ? "Reserva" : "Evento";
  return {
    comando: {
      command: `excluir${tipo}`,
      entity_id: ocorrencia.event_id,
      observed_version: versao,
      changes: { delete_version: { seen: versao, next: null } },
    },
    desfazer: (versao: number): Comando => ({
      command: `restaurar${tipo}`,
      entity_id: ocorrencia.event_id,
      observed_version: versao,
      changes: { deleted_version: { seen: versao, next: null } },
    }),
  };
}

export function destinoNoFuso(
  posicao: PosicaoNaSemana,
  fusoDaConta: Fuso,
  fusoDoEvento: Fuso,
  diaInteiro = false,
) {
  if (diaInteiro || fusoDaConta === fusoDoEvento)
    return { date: posicao.dia, time: escreverHora(posicao.minuto) };
  const instante = instanteDaParede(`${posicao.dia}T${escreverHora(posicao.minuto)}`, fusoDaConta);
  const destino = instante && paredeDe(instante, fusoDoEvento);
  return destino
    ? { date: destino.slice(0, 10), time: destino.slice(11) }
    : { date: posicao.dia, time: escreverHora(posicao.minuto) };
}
