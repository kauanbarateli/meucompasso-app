/** As escolhas do primeiro acesso que não dependem de tela, de rede nem de qual casca é. */

export type Etapa = "boas_vindas" | "perfil" | "painel" | "cofre" | "contas" | "revisao";
export type Tela = Etapa | "retomar" | "fim";

export interface Progresso {
  current_step: Etapa;
  completed_steps: readonly Etapa[];
  skipped_steps: readonly Etapa[];
  finished: boolean;
  resume_seen: boolean;
}

const ORDEM: readonly Etapa[] = ["boas_vindas", "perfil", "painel", "cofre", "contas", "revisao"];

/** As etapas contadas em "Etapa 1 de N": as boas-vindas não contam. */
export function etapasDaConta({ cofre, contas }: { cofre: boolean; contas: boolean }): Etapa[] {
  return ORDEM.filter(
    (etapa) =>
      etapa !== "boas_vindas" && (etapa !== "cofre" || cofre) && (etapa !== "contas" || contas),
  );
}

const posicao = (etapa: Etapa) => ORDEM.indexOf(etapa);

export function depoisDe(etapa: Etapa, etapas: readonly Etapa[]): Etapa {
  return etapas.find((outra) => posicao(outra) > posicao(etapa)) ?? "revisao";
}

export function antesDe(etapa: Etapa, etapas: readonly Etapa[]): Etapa {
  return etapas.findLast((outra) => posicao(outra) < posicao(etapa)) ?? "boas_vindas";
}

const temProgresso = (progresso: Progresso) =>
  progresso.current_step !== "boas_vindas" ||
  progresso.completed_steps.length > 0 ||
  progresso.skipped_steps.length > 0;

/**
 * Como a pessoa chegou: abrindo o aplicativo, pelo convite do Painel, ou de dentro (foi ao Cofre
 * ou às contas, ou já passou por aqui nesta janela).
 */
export type Chegada = "nova" | "convidada" | "dentro";

export function telaDeEntrada(
  progresso: Progresso,
  etapas: readonly Etapa[],
  chegada: Chegada,
): Tela {
  if (progresso.finished) return "fim";
  const interrompida = chegada === "convidada" || (chegada === "nova" && !progresso.resume_seen);
  if (interrompida && temProgresso(progresso)) return "retomar";
  const atual = progresso.current_step;
  if (atual === "boas_vindas" || etapas.includes(atual)) return atual;
  return depoisDe(atual, etapas);
}

/**
 * O convite ao abrir o Painel: uma vez só, a quem parou no meio, e nunca no mesmo uso em que a
 * pessoa saiu. Quem não começou não é puxado.
 */
export const convidaAVoltar = (progresso: Progresso, chegada: Chegada) =>
  chegada === "nova" && !progresso.finished && !progresso.resume_seen && temProgresso(progresso);

const sem = (lista: readonly Etapa[], etapa: Etapa) => lista.filter((outra) => outra !== etapa);

export function aoAvancar(progresso: Progresso, etapa: Etapa, etapas: readonly Etapa[]) {
  return {
    current_step: depoisDe(etapa, etapas),
    completed_steps: [...sem(progresso.completed_steps, etapa), etapa],
    skipped_steps: sem(progresso.skipped_steps, etapa),
  };
}

export function aoPular(progresso: Progresso, etapa: Etapa, etapas: readonly Etapa[]) {
  return {
    current_step: depoisDe(etapa, etapas),
    completed_steps: sem(progresso.completed_steps, etapa),
    skipped_steps: [...sem(progresso.skipped_steps, etapa), etapa],
  };
}
