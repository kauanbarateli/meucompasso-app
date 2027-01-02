/**
 * O compromisso como é guardado, e o que uma alteração faz com ele. Não lê nem grava: serve à tabela
 * do serviço e à cópia do aparelho, para as duas decidirem igual.
 */
import type { Id } from "@app/base/identificadores";
import type { DiaCivil, Fuso } from "@app/base/tempo";
import { diaDaChaveDaExcecao, quandoDoComando } from "../contrato.ts";
import {
  type DefinicaoDeEvento,
  type Excecao,
  LIMITE_DE_EXCECOES,
  OCORRENCIA_INVALIDA,
  ocorreEm,
  type Quando,
  quandoDoEvento,
  type ReservaDeTempo,
} from "../dominio.ts";

// A versão das exceções acompanha a última mudança delas, dentro do mesmo JSON já migrado.
export type DefinicaoGravada = DefinicaoDeEvento & { exceptions_version?: number };

/** Os campos como o caminho comum os entrega, já conferidos pelo contrato. */
type Alterados = Readonly<Record<string, unknown>>;

/** Uma sessão de estudo como o plano a pede à agenda. */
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

/** Os campos do compromisso próprio que guarda a sessão, na categoria estudo. */
export function camposDaSessaoDeEstudo(
  { titulo, data, inicio, minutos }: SessaoNaAgenda,
  fusoDaConta: Fuso,
) {
  return {
    title: titulo,
    category: "study",
    location: "",
    description: "",
    quando: {
      schedule: {
        date: data,
        time: relogio(inicio),
        time_zone: fusoDaConta,
        duration_minutes: minutos,
      },
      recurrence: null,
    },
  };
}

/** Os dias civis que o compromisso pode ocupar: `last_on` nulo é série sem término. */
export function periodoDoCompromisso(definicao: DefinicaoDeEvento | ReservaDeTempo) {
  if ("task_id" in definicao) {
    return {
      first_on: definicao.schedule.date,
      last_on: definicao.schedule.date as DiaCivil | null,
    };
  }
  const inicio = definicao.schedule.date;
  let first_on = inicio;
  let last_on = definicao.recurrence ? definicao.recurrence.until : inicio;
  for (const excecao of definicao.exceptions) {
    const data = excecao.replacement?.schedule.date;
    if (!data) continue;
    if (data < first_on) first_on = data;
    if (last_on && data > last_on) last_on = data;
  }
  return { first_on, last_on };
}

export function definicaoNormalizada(gravada: DefinicaoGravada) {
  const { exceptions_version: _versao, ...definicao } = gravada;
  return {
    ...definicao,
    ...quandoDoEvento(definicao),
    location: definicao.location ?? "",
    description: definicao.description ?? "",
  };
}

export function definicaoNova(campos: Alterados): DefinicaoDeEvento {
  return {
    title: campos.title as string,
    category: campos.category as DefinicaoDeEvento["category"],
    location: campos.location as string,
    description: campos.description as string,
    ...(campos.quando as Quando),
    exceptions: [],
  };
}

/** Os campos que um comando pode ter visto: é sobre eles que o caminho comum acha o conflito. */
export function camposDoEvento(gravada: DefinicaoGravada, versao: number): Record<string, unknown> {
  const { title, category, location, description, exceptions } = definicaoNormalizada(gravada);
  const porDia = exceptions.map(({ original_date, replacement }) => [
    `exception_${original_date.replaceAll("-", "_")}`,
    { replacement },
  ]);
  return {
    title,
    category,
    location,
    description,
    quando: quandoDoEvento(gravada),
    exceptions_version: gravada.exceptions_version ?? 0,
    delete_version: versao,
    excluido: false,
    ...Object.fromEntries(porDia),
  };
}

function mudancaDeExcecao(campos: Alterados) {
  for (const [chave, valor] of Object.entries(campos)) {
    const data = diaDaChaveDaExcecao(chave);
    if (data) return { data, valor: valor as Pick<Excecao, "replacement"> | null };
  }
  return null;
}

function atualizarExcecoes(definicao: DefinicaoDeEvento, campos: Alterados) {
  if (campos.exceptions_version === null) return [];
  const mudanca = mudancaDeExcecao(campos);
  if (!mudanca) return definicao.exceptions;
  const exceptions = definicao.exceptions.filter((e) => e.original_date !== mudanca.data);
  if (mudanca.valor) exceptions.push({ original_date: mudanca.data, ...mudanca.valor });
  return exceptions.sort((a, b) => a.original_date.localeCompare(b.original_date));
}

/** A edição aplica só os campos enviados à definição atual. */
export function definicaoEditada(
  atual: { definition: DefinicaoDeEvento; exceptions_version: number },
  campos: Alterados,
  versao: number,
): DefinicaoGravada {
  const anterior = atual.definition;
  const exceptions = atualizarExcecoes(anterior, campos);
  const mudouExcecoes =
    exceptions !== anterior.exceptions && (exceptions.length > 0 || anterior.exceptions.length > 0);
  return {
    ...anterior,
    ...(campos.quando as Quando | undefined),
    title: (campos.title as string | undefined) ?? anterior.title,
    location: (campos.location as string | undefined) ?? anterior.location ?? "",
    description: (campos.description as string | undefined) ?? anterior.description ?? "",
    category: (campos.category as DefinicaoDeEvento["category"] | undefined) ?? anterior.category,
    exceptions,
    exceptions_version: mudouExcecoes ? versao : atual.exceptions_version,
  };
}

/** Por que a mudança de um dia só não vale para esta série, se não valer. */
export function recusaDaOcorrencia(definition: DefinicaoDeEvento | undefined, campos: Alterados) {
  const mudanca = mudancaDeExcecao(campos);
  if (!definition || !mudanca) return OCORRENCIA_INVALIDA;
  const quando = quandoDoComando.parse(quandoDoEvento(definition));
  if (
    !definition.recurrence ||
    !ocorreEm(definition, mudanca.data) ||
    JSON.stringify(quando) !== JSON.stringify(campos.quando)
  ) {
    return OCORRENCIA_INVALIDA;
  }
  const existe = definition.exceptions.some((e) => e.original_date === mudanca.data);
  if (mudanca.valor && !existe && definition.exceptions.length >= LIMITE_DE_EXCECOES) {
    return {
      code: "invalido",
      message: `A série já tem ${LIMITE_DE_EXCECOES} exceções. Desfaça uma exceção existente para alterar outro dia.`,
    };
  }
  return null;
}
