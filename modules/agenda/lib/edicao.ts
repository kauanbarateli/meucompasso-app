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

function mesmoHorario(a: Horario, b: Horario) {
  return (
    a.date === b.date &&
    a.time === b.time &&
    a.time_zone === b.time_zone &&
    a.duration_minutes === b.duration_minutes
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
  const horario = reserva?.schedule ?? atual?.schedule;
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
    return deslocarRepeticao({ schedule: { date: data }, recurrence: regra }, diaCivil(date));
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
  return rascunho.ate ?? repeticaoDeslocada(rascunho)?.until ?? "";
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
  if (base.recurrence && escopo === "one") {
    const { location, description, ...demais } = texto;
    const previa = base.exceptions.find(
      (item) => item.original_date === ocorrencia.original_date,
    )?.replacement;
    const localEnviado = location === original.location ? previa?.location : location;
    const descricaoEnviada =
      description === original.description ? previa?.description : description;
    return mudancaDaExcecao(evento, ocorrencia, {
      replacement: {
        ...demais,
        schedule: quando.schedule,
        ...(localEnviado !== undefined && { location: localEnviado }),
        ...(descricaoEnviada !== undefined && { description: descricaoEnviada }),
      },
    });
  }

  const vistos = quandoDoEvento(base);
  let proximos = quandoDoEvento(quando);
  if (base.recurrence && quando.recurrence) {
    const dias =
      (Date.parse(quando.schedule.date) - Date.parse(original.schedule.date)) / 86_400_000;
    const schedule = mesmoHorario(quando.schedule, original.schedule)
      ? base.schedule
      : { ...quando.schedule, date: somarDias(base.schedule.date, dias) };
    proximos = quandoDoEvento({
      schedule,
      recurrence: acao === "mover" ? deslocarRepeticao(base, schedule.date) : quando.recurrence,
    });
  }
  const changes: Comando["changes"] = {};
  for (const campo of ["title", "location", "description", "category"] as const) {
    if (texto[campo] !== (original[campo] ?? "")) {
      changes[campo] = { seen: base[campo] ?? "", next: texto[campo] };
    }
  }
  if (
    !mesmoHorario(vistos.schedule, proximos.schedule) ||
    !comparar(vistos.recurrence, proximos.recurrence)
  )
    changes.quando = { seen: vistos, next: proximos };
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
