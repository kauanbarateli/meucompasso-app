/**
 * Regras que o serviço e o Mac usam (ADRs 0124 e 0133). Puras: o que precisa ser lido chega por
 * parâmetro, e cada lado grava do seu jeito.
 */
import type { Id } from "@app/base/identificadores";
import {
  type DiaCivil,
  diaCivil,
  diaCivilDe,
  type Fuso,
  type Instante,
  instante,
  paredeDe,
  somarDias,
} from "@app/base/tempo";
import type { z } from "zod";
import type { estadoDoCurso } from "../contrato.ts";
import {
  distribuir,
  type Mantida,
  minutosQueResolvem,
  type PedidoDePlano,
  type Sessao,
} from "./distribuicao.ts";
import {
  type AulaDoPlano,
  conteudoDoPlano,
  type Momento,
  previaAindaVale,
  replanejar,
  type SessaoDoPlano,
  sessoesNaExclusaoDoCurso,
  sessoesQueSaemComOPlano,
  tituloDaSessao,
  trocasDoReplanejamento,
} from "./plano.ts";
import type { Janela, PlanoGuardado, SessaoGuardada } from "./plano-contrato.ts";
import { type EstadoDaSessao, estadoDaSessao } from "./sessao-contrato.ts";

export type Curso = z.infer<typeof estadoDoCurso>;

/* Curso */

export const PROJETO_INDISPONIVEL = {
  code: "registro_indisponivel",
  message: "Este projeto não está disponível.",
} as const;

export const CADERNO_A_CONFERIR = { code: "invalido", message: "Confira o caderno." } as const;

/** O curso leva o caderno e o nome dele juntos, ou nenhum dos dois. */
export const cadernoNaoConfere = (curso: Pick<Curso, "notebook_id">, nome: unknown) =>
  (curso.notebook_id === null) !== (nome === null);

/** O que o curso liga ao projeto dele: ele mesmo e o caderno. */
export function alvosDoCurso(
  id: string,
  { project_id, notebook_id }: Pick<Curso, "project_id" | "notebook_id">,
) {
  if (!project_id) return [];
  const project = project_id as Id;
  const alvos = [{ project, kind: "curso", target: id as Id }];
  if (notebook_id) alvos.push({ project, kind: "caderno", target: notebook_id as Id });
  return alvos;
}

export const ganhouProjeto = (
  antes: Pick<Curso, "project_id">,
  depois: Pick<Curso, "project_id">,
) => !antes.project_id && Boolean(depois.project_id);

/** O caderno não troca, e o projeto, depois de escolhido, também não. */
export function edicaoDoProjeto(
  antes: Pick<Curso, "project_id" | "notebook_id">,
  depois: Pick<Curso, "project_id" | "notebook_id">,
): "recusada" | "sem_mudanca" | "conferir" {
  if (antes.notebook_id !== depois.notebook_id) return "recusada";
  if (antes.project_id && antes.project_id !== depois.project_id) return "recusada";
  return antes.project_id === depois.project_id ? "sem_mudanca" : "conferir";
}

export function aulasPorProjetoDosCursos(
  cursos: Iterable<Curso>,
): ReadonlyMap<string, readonly ("done" | "open")[]> {
  const resposta = new Map<string, ("done" | "open")[]>();
  for (const curso of cursos)
    if (curso.project_id)
      resposta.set(
        curso.project_id,
        curso.subjects.flatMap((materia) =>
          materia.lessons.map((aula) => (aula.completed ? "done" : "open")),
        ),
      );
  return resposta;
}

/* Sessão */

export const SESSAO_INDISPONIVEL = {
  code: "registro_indisponivel",
  message: "Esta sessão não está disponível.",
} as const;

export const lerSessao = (state: string) => estadoDaSessao.parse(JSON.parse(state));

/** A data do recibo não muda quando se corrige texto ou minutos mais tarde. */
export function estadoPersistido(state: string, anterior: string | null, agora: string) {
  const novo = lerSessao(state);
  const antes = anterior ? lerSessao(anterior) : null;
  if (
    novo.status === "concluida" &&
    (!antes || antes.status === "andando" || antes.status === "pausada")
  )
    novo.completed_at = agora;
  else if (antes?.completed_at) novo.completed_at = antes.completed_at;
  return JSON.stringify(novo);
}

export function materiaEAulaExistem(curso: Curso, estado: EstadoDaSessao) {
  const materia = curso.subjects.find((item) => item.id === estado.subject_id);
  return Boolean(
    materia &&
      (!estado.lesson_id || materia.lessons.some((aula) => aula.id === estado.lesson_id)),
  );
}

export interface SessaoPlanejada {
  id: Id;
  planoId: Id;
  cursoId: Id;
  materiaId: Id;
  aulaId: Id | null;
  tipo: SessaoDoPlano["tipo"];
  data: DiaCivil;
  inicio: number;
  minutos: number;
  fixada: boolean;
  titulo: string;
}

/** A sessão que se diz planejada é mesmo a daquele plano, curso, matéria e aula. */
export const ehASessaoPlanejada = (planejada: SessaoPlanejada, estado: EstadoDaSessao) =>
  planejada.id === estado.planned_id &&
  planejada.planoId === estado.plan_id &&
  planejada.cursoId === estado.course_id &&
  planejada.materiaId === estado.subject_id &&
  planejada.aulaId === estado.lesson_id;

/** O curso com a aula da sessão concluída. Nulo quando não há o que mudar. */
export function cursoComAulaConcluida(state: string, estado: EstadoDaSessao): string | null {
  const curso = JSON.parse(state) as Curso;
  const aula = curso.subjects
    .find((materia) => materia.id === estado.subject_id)
    ?.lessons.find((item) => item.id === estado.lesson_id);
  if (!aula) throw new Error("Aula ausente.");
  if (aula.completed) return null;
  aula.completed = true;
  return JSON.stringify(curso);
}

type Situacao = EstadoDaSessao["status"];
export interface Transicao {
  origens: readonly Situacao[];
  destino: Situacao;
}

export const TRANSICOES = {
  pausarSessaoEstudo: { origens: ["andando"], destino: "pausada" },
  retomarSessaoEstudo: { origens: ["pausada"], destino: "andando" },
  encerrarSessaoEstudo: { origens: ["andando", "pausada"], destino: "concluida" },
  corrigirSessaoEstudo: { origens: ["concluida"], destino: "concluida" },
  desfazerSessaoEstudo: { origens: ["concluida"], destino: "desfeita" },
} as const satisfies Record<string, Transicao>;

export const criacaoPermitida = (estado: EstadoDaSessao, status: "andando" | "concluida") =>
  estado.status === status && (status !== "andando" || estado.accumulated_ms === 0);

export function transicaoPermitida(
  antes: EstadoDaSessao,
  depois: EstadoDaSessao,
  { origens, destino }: Transicao,
) {
  const mesma =
    antes.course_id === depois.course_id &&
    antes.subject_id === depois.subject_id &&
    antes.lesson_id === depois.lesson_id &&
    antes.plan_id === depois.plan_id &&
    antes.planned_id === depois.planned_id;
  if (!mesma || !origens.includes(antes.status) || depois.status !== destino) return false;
  if (destino === "pausada") return depois.accumulated_ms >= antes.accumulated_ms;
  if (destino === "andando") return depois.accumulated_ms === antes.accumulated_ms;
  if (destino === "desfeita")
    return (
      depois.minutes === antes.minutes && depois.day === antes.day && depois.note === antes.note
    );
  return true;
}

/** A sessão planejada como a tarefa que a mostra. Nulo quando ela já não aparece. */
export function tarefaDaSessao(
  planejada: Pick<SessaoPlanejada, "id" | "data" | "inicio" | "titulo">,
  registros: readonly { estado: EstadoDaSessao; changed_at: string | Date }[],
  hoje: DiaCivil,
  fuso: Fuso,
) {
  const dela = registros.filter(({ estado }) => estado.planned_id === planejada.id);
  const concluida = dela.findLast(({ estado }) => estado.status === "concluida");
  const aberta = dela.findLast(
    ({ estado }) => estado.status === "andando" || estado.status === "pausada",
  );
  const terminou = concluida
    ? instante(concluida.estado.completed_at ?? new Date(concluida.changed_at).toISOString())
    : null;
  if (terminou && planejada.data < hoje && diaCivilDe(terminou, fuso) !== hoje) return null;
  const status = concluida
    ? ("done" as const)
    : aberta
      ? ("in_progress" as const)
      : ("open" as const);
  const hora = `${String(Math.floor(planejada.inicio / 60)).padStart(2, "0")}:${String(planejada.inicio % 60).padStart(2, "0")}`;
  return {
    tarefa: {
      id: planejada.id,
      version: 1,
      title: planejada.titulo,
      description: "",
      due_on: planejada.data,
      due_time: hora,
      status,
      completed_at: terminou,
    },
    situacaoOriginal: concluida ? "Concluída" : aberta ? "Em andamento" : "A fazer",
  };
}

/* Plano */

/** A prova mais distante que ganha plano: a agenda é lida dia a dia até ela. */
const DIAS_ATE_A_PROVA = 366;

export const PLANO_SEM_MATERIA = {
  code: "registro_indisponivel",
  message: "Esta matéria não está disponível.",
} as const;
export const PLANO_A_CONFERIR = { code: "invalido", message: "Confira o plano." } as const;
export const AGENDA_MUDOU = {
  code: "agenda_mudou",
  message: "A agenda mudou desde a prévia.",
} as const;
export const MATERIA_COM_PLANO = {
  code: "invalido",
  message: "Esta matéria já tem um plano.",
} as const;

export interface MateriaDoPlano {
  id: string;
  name: string;
  lessons: AulaDoPlano[];
}

export function materiaNoCurso(state: string, subject_id: string): MateriaDoPlano | null {
  const { subjects } = JSON.parse(state) as { subjects: MateriaDoPlano[] };
  return subjects.find((materia) => materia.id === subject_id) ?? null;
}

export function momentoDaConta(agora: Instante, fuso: Fuso): Momento {
  const parede = paredeDe(agora, fuso);
  return {
    hoje: diaCivil(parede.slice(0, 10)),
    agora: Number(parede.slice(11, 13)) * 60 + Number(parede.slice(14, 16)),
  };
}

export const provaDistante = (prova: DiaCivil, { hoje }: Momento) =>
  prova > somarDias(hoje, DIAS_ATE_A_PROVA);

const nomesDasAulas = ({ lessons }: MateriaDoPlano) =>
  new Map(lessons.map(({ id, name }) => [id, name]));

const comoRegra = ({ date, start, minutes, kind, lesson_id }: Omit<SessaoGuardada, "fixed">) => ({
  data: diaCivil(date),
  inicio: start,
  minutos: minutes,
  tipo: kind,
  aulaId: lesson_id,
});

const quando = ({ data, inicio, minutos }: Mantida) => ({
  date: data,
  start: inicio,
  minutes: minutos,
});

/** As sessões de um plano que ainda estão na agenda, com o nome que a pessoa vê. */
export function sessoesDoPlano(
  planoId: string,
  plano: PlanoGuardado,
  materia: MateriaDoPlano,
  noRelogio: readonly SessaoDoPlano[],
): SessaoPlanejada[] {
  const nomes = nomesDasAulas(materia);
  const partes = new Map(plano.sessions.map((sessao) => [sessao.id, sessao]));
  return noRelogio.map((sessao) => ({
    id: sessao.id as Id,
    planoId: planoId as Id,
    cursoId: plano.course_id as Id,
    materiaId: plano.subject_id as Id,
    aulaId: sessao.aulaId as Id | null,
    tipo: sessao.tipo,
    data: sessao.data,
    inicio: sessao.inicio,
    minutos: sessao.minutos,
    fixada: sessao.fixada,
    titulo: tituloDaSessao(
      {
        ...sessao,
        parte: partes.get(sessao.id)?.part ?? 1,
        partes: partes.get(sessao.id)?.parts ?? 1,
      },
      materia.name,
      nomes,
    ),
  }));
}

export const emOrdemDeHorario = (
  a: Pick<SessaoPlanejada, "data" | "inicio">,
  b: Pick<SessaoPlanejada, "data" | "inicio">,
) => a.data.localeCompare(b.data) || a.inicio - b.inicio;

/**
 * O que a regra de distribuição precisa, menos os horários tomados: quem lê a agenda é cada lado,
 * e só quando a prova ainda está por vir e perto (`leAgenda`).
 */
export function preparoDoPlano({
  janela,
  materia,
  momento,
  existentes,
  sessoes,
  planoId,
}: {
  janela: Janela;
  materia: MateriaDoPlano;
  momento: Momento;
  /** As do plano que se replaneja, no horário em que estão. */
  existentes: readonly SessaoDoPlano[];
  /** Todas as sessões registradas da conta. */
  sessoes: readonly EstadoDaSessao[];
  planoId: string | null;
}) {
  const registros = sessoes.filter(
    (registro) =>
      registro.status === "concluida" &&
      registro.course_id === janela.course_id &&
      registro.subject_id === janela.subject_id &&
      (registro.plan_id === planoId || registro.plan_id === null),
  );
  const estudado = new Map<string, number>();
  for (const registro of registros)
    if (registro.lesson_id)
      estudado.set(
        registro.lesson_id,
        (estudado.get(registro.lesson_id) ?? 0) + (registro.minutes ?? 0),
      );
  const concluidas = new Set(
    registros.flatMap((registro) => (registro.planned_id ? [registro.planned_id] : [])),
  );
  const minutosHoje = registros
    .filter((registro) => registro.day === momento.hoje)
    .reduce((total, registro) => total + (registro.minutes ?? 0), 0);
  const restamAulas = materia.lessons.some(
    (aula) => !aula.completed && (estudado.get(aula.id) ?? 0) < aula.minutes,
  );
  const { mantidas, retiradas, usadoHoje } = replanejar(
    existentes,
    momento,
    restamAulas,
    concluidas,
    minutosHoje,
  );
  const prova = diaCivil(janela.exam_on);
  const aulas = conteudoDoPlano(materia.lessons, new Set(janela.removed), estudado);
  return {
    materia,
    momento,
    existentes,
    retiradas,
    prova,
    leAgenda: prova > momento.hoje && !provaDistante(prova, momento),
    pedido: (ocupados: PedidoDePlano["ocupados"]): PedidoDePlano => ({
      aulas,
      prova,
      hoje: momento.hoje,
      agora: momento.agora,
      minutosPorDia: janela.minutes_per_day,
      dias: janela.weekdays,
      faixa: { inicio: janela.from, fim: janela.to },
      ocupados,
      mantidas,
      usadoHoje,
    }),
  };
}

export interface PlanoReunido {
  materia: MateriaDoPlano;
  momento: Momento;
  pedido: PedidoDePlano;
  existentes: readonly SessaoDoPlano[];
  retiradas: readonly SessaoDoPlano[];
}

/** Uma sobra não tem hora; o nome não depende dela. */
const VAZIA = { data: "1970-01-01" as DiaCivil, inicio: 0, parte: 1, partes: 1 };

/** O que a tela mostra antes de qualquer coisa entrar na agenda. */
export function previaDoPedido(
  { materia, momento, pedido, retiradas }: PlanoReunido,
  plano: PlanoGuardado | null,
) {
  if (provaDistante(pedido.prova, momento)) return { status: "prova_distante" as const };
  const resultado = distribuir(pedido);
  if (resultado.situacao === "prova_passada") return { status: "prova_passada" as const };
  const nomes = nomesDasAulas(materia);
  const titulo = (sessao: Sessao) => tituloDaSessao(sessao, materia.name, nomes);
  const dadas = new Map(plano?.sessions.map((sessao) => [sessao.id, comoRegra(sessao)]));
  const { trocas, acrescentadas } = trocasDoReplanejamento(retiradas, resultado.sessoes, dadas);
  return {
    status: "calculada" as const,
    sessions: resultado.sessoes.map((sessao) => ({
      ...quando(sessao),
      kind: sessao.tipo,
      lesson_id: sessao.aulaId,
      part: sessao.parte,
      parts: sessao.partes,
      title: titulo(sessao),
    })),
    missing: resultado.faltam,
    leftovers: resultado.sobras.map((sobra) => ({
      kind: sobra.tipo,
      lesson_id: sobra.aulaId,
      minutes: sobra.minutos,
      title: tituloDaSessao({ ...sobra, ...VAZIA }, materia.name, nomes),
    })),
    minutes_that_fit: resultado.faltam ? minutosQueResolvem(pedido) : null,
    // Só no replanejamento: o que muda de lugar, com o horário de antes e o novo.
    changes: plano
      ? trocas.map(({ antes, depois, movida }) => ({
          session_id: antes.id,
          title: titulo({ ...antes, parte: 1, partes: 1 }),
          before: quando(antes),
          after: depois && quando(depois),
          moved: movida,
        }))
      : [],
    added: plano ? acrescentadas.length : 0,
  };
}

/** A proposta aceita ainda cabe no curso e na agenda de agora? */
export function recusaDaProposta(
  sessoes: readonly Omit<SessaoGuardada, "fixed">[],
  { materia, momento, pedido }: PlanoReunido,
) {
  if (pedido.prova <= momento.hoje || provaDistante(pedido.prova, momento))
    return PLANO_A_CONFERIR;
  const aulas = nomesDasAulas(materia);
  if (sessoes.some(({ kind, lesson_id }) => kind === "aula" && !aulas.has(lesson_id ?? "")))
    return AGENDA_MUDOU;
  return previaAindaVale(pedido, sessoes.map(comoRegra)) ? null : AGENDA_MUDOU;
}

/** Os compromissos que as sessões aceitas viram na agenda. */
export const compromissosDasSessoes = (
  sessoes: readonly Omit<SessaoGuardada, "fixed">[],
  materia: MateriaDoPlano,
) =>
  sessoes.map((sessao) => ({
    id: sessao.id as Id,
    titulo: tituloDaSessao(
      { ...comoRegra(sessao), parte: sessao.part, partes: sessao.parts },
      materia.name,
      nomesDasAulas(materia),
    ),
    data: diaCivil(sessao.date),
    inicio: sessao.start,
    minutos: sessao.minutes,
  }));

export const sessoesLivres = (
  sessoes: readonly Omit<SessaoGuardada, "fixed">[],
): SessaoGuardada[] => sessoes.map((sessao) => ({ ...sessao, fixed: false }));

/** Fica o que continua na agenda, com o horário que o plano deu, para se saber o que foi movido. */
export function planoRegravado(
  janela: Janela,
  anterior: PlanoGuardado,
  { existentes, retiradas }: PlanoReunido,
  novas: readonly Omit<SessaoGuardada, "fixed">[],
): PlanoGuardado {
  const saem = new Set(retiradas.map(({ id }) => id));
  const ficam = new Set(existentes.map(({ id }) => id).filter((id) => !saem.has(id)));
  return {
    ...janela,
    sessions: [...anterior.sessions.filter(({ id }) => ficam.has(id)), ...sessoesLivres(novas)],
  };
}

export const planoComSessaoFixada = (
  plano: PlanoGuardado,
  session_id: unknown,
  fixa: boolean,
): PlanoGuardado => ({
  ...plano,
  sessions: plano.sessions.map((sessao) =>
    sessao.id === session_id ? { ...sessao, fixed: fixa } : sessao,
  ),
});

/** Ao remover o plano: sai o que está por vir, menos o concluído e o que já tem registro. */
export function saemComORemovido(
  existentes: readonly SessaoDoPlano[],
  momento: Momento,
  materia: MateriaDoPlano | null,
  sessoes: readonly EstadoDaSessao[],
) {
  const concluidas = new Set(materia?.lessons.filter((aula) => aula.completed).map(({ id }) => id));
  const registradas = new Set(
    sessoes.flatMap((sessao) =>
      sessao.status === "concluida" && sessao.planned_id ? [sessao.planned_id] : [],
    ),
  );
  return sessoesQueSaemComOPlano(existentes, momento, concluidas).filter(
    (sessao) => !registradas.has(sessao.id),
  );
}

/** Para a confirmação de excluir o curso: quantas sessões saem e quais fixadas ficam. */
export function resumoDaExclusao(
  planos: readonly (readonly SessaoDoPlano[])[],
  momento: Momento,
) {
  const partes = planos.map((sessoes) => sessoesNaExclusaoDoCurso(sessoes, momento));
  return {
    plans: planos.length,
    leaving: partes.reduce((total, { saem }) => total + saem.length, 0),
    staying: partes.flatMap(({ ficam }) => ficam.map(quando)),
  };
}
