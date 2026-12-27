/** Regras de Estudos; datas e horários entram pela conta, nunca pelo relógio global. */
import type { ComandoDeTeclado } from "@app/base/comandos";
import { type DiaCivil, diaCivilDe, type Fuso, type Instante } from "@app/base/tempo";
import { progresso } from "@app/projetos/dominio";

/** A tela do plano agrupa as sessões por semana como a Agenda conta as semanas. */
export { inicioDaSemana } from "@app/agenda/dominio";

export const ID_DA_PREFERENCIA_DE_ESTUDOS = "01990000-0000-7000-8000-000000000004";

export interface AulaParaContagem {
  concluida: boolean;
}
export type SituacaoDaMateria = "a_comecar" | "em_andamento" | "concluida";
export interface Prova {
  nome: string;
  data: DiaCivil | null;
}

/** Projetos mantém a única conta; cada aula é uma unidade, nunca uma média de matérias. */
export function contagemDeAulas(materias: Iterable<Iterable<AulaParaContagem>>) {
  const situacoes: ("done" | "open")[] = [];
  for (const materia of materias)
    for (const aula of materia) situacoes.push(aula.concluida ? "done" : "open");
  return progresso(situacoes);
}

/** A pessoa pode trocar a sugestão; ela não altera as aulas. */
export function situacaoSugerida(aulas: readonly AulaParaContagem[]): SituacaoDaMateria {
  if (!aulas.some((aula) => aula.concluida)) return "a_comecar";
  return aulas.every((aula) => aula.concluida) ? "concluida" : "em_andamento";
}

/** A diferença é de dias civis e não de horas, inclusive na mudança de fuso. */
export function fraseDaProva(data: DiaCivil, agora: Instante, fuso: Fuso): string | null {
  const hoje = diaCivilDe(agora, fuso);
  const dias = Math.round(
    (Date.parse(`${data}T00:00:00Z`) - Date.parse(`${hoje}T00:00:00Z`)) / 86400000,
  );
  if (dias < 0) return null;
  if (dias === 0) return "É hoje";
  if (dias === 1) return "É amanhã";
  return `Faltam ${dias} dias`;
}

export function proximaProva<T extends Prova>(
  provas: readonly T[],
  agora: Instante,
  fuso: Fuso,
): T | null {
  const hoje = diaCivilDe(agora, fuso);
  return (
    [...provas]
      .filter((prova) => prova.data !== null && prova.data >= hoje)
      .sort((a, b) => (a.data ?? "").localeCompare(b.data ?? ""))[0] ?? null
  );
}

/** A escolha da placa vem do identificador, sem interpretar o nome da matéria. */
export function iconeDaMateria(id: string): "book" | "type" | "palette" | "panels" | "graduation" {
  const opcoes = ["book", "type", "palette", "panels", "graduation"] as const;
  const numero = [...id].reduce(
    (soma, letra) => (soma * 31 + letra.charCodeAt(0)) % opcoes.length,
    0,
  );
  return opcoes[numero] ?? "book";
}

/** O comando abre a mesma proposta da tela de Estudos. */
export const COMANDOS_DOS_ESTUDOS: readonly ComandoDeTeclado[] = [
  { id: "estudos.novo", modulo: "estudos", nome: "Novo curso", icone: "capelo", tela: "/estudos" },
];

export {
  type CronometroDeEstudo,
  encerrarCronometro,
  iniciarCronometro,
  pausarCronometro,
  resumoDaSemana,
  retomarCronometro,
  type SessaoParaResumo,
} from "./lib/sessoes.ts";

/** O que a sessão pede ao hábito. Quem recebe decide se o dia vale (ADR 0133). */
export type PedidoAoHabito =
  { acao: "registrar"; habito: string; dia: DiaCivil } | { acao: "retirar" } | null;

/**
 * Só a sessão que acaba de ser concluída conta, e só com o curso ligado. Depois disso ela leva a
 * própria contribuição: corrigir o dia a move, desfazer a retira, e desligar não mexe nela.
 */
export function pedidoAoHabito({
  situacao,
  dia,
  concluindo,
  atual,
  ligado,
}: {
  situacao: "andando" | "pausada" | "concluida" | "desfeita";
  dia: DiaCivil;
  concluindo: boolean;
  atual: { habito: string; dia: DiaCivil } | null;
  ligado: string | null;
}): PedidoAoHabito {
  if (situacao === "desfeita") return atual ? { acao: "retirar" } : null;
  if (situacao !== "concluida") return null;
  if (atual) return atual.dia === dia ? null : { acao: "registrar", habito: atual.habito, dia };
  return concluindo && ligado ? { acao: "registrar", habito: ligado, dia } : null;
}

/** A tarefa da sessão usa o projeto do curso da matéria, quando existir. */
export function projetoDaSessaoPlanejada(
  sessao: string,
  planos: readonly { course_id: string; sessions: readonly { id: string }[] }[],
  cursos: readonly { id: string; project_id: string | null }[],
): string | null {
  const plano = planos.find((item) => item.sessions.some((item) => item.id === sessao));
  return cursos.find((curso) => curso.id === plano?.course_id)?.project_id ?? null;
}
