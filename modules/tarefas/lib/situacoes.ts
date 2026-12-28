import { type AcaoDaTarefa, type Situacao, transicaoDaTarefa } from "../dominio.ts";

export const nomesDasSituacoes: Record<Situacao, string> = {
  open: "A fazer",
  in_progress: "Em andamento",
  paused: "Pausada",
  done: "Concluída",
  cancelled: "Cancelada",
};

export const acoes = {
  Iniciar: { acao: "iniciar", comando: "iniciarTarefa" },
  Pausar: { acao: "pausar", comando: "pausarTarefa" },
  Concluir: { acao: "concluir", comando: "concluirTarefa" },
  Reabrir: { acao: "reabrir", comando: "reabrirTarefa" },
  "Cancelar tarefa": { acao: "cancelar", comando: "cancelarTarefa" },
} as const satisfies Record<string, { acao: AcaoDaTarefa; comando: string }>;

export type Acao = keyof typeof acoes;
export const acoesDisponiveis = (status: Situacao) =>
  (Object.keys(acoes) as Acao[]).filter((rotulo) => transicaoDaTarefa(status, acoes[rotulo].acao));
