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

/** Só quem veio pelo convite vê "Voltar de onde parou"; os outros caem na etapa em que estão. */
export function telaDeEntrada(
  progresso: Progresso,
  etapas: readonly Etapa[],
  peloConvite = false,
): Tela {
  if (progresso.finished) return "fim";
  if (peloConvite && temProgresso(progresso)) return "retomar";
  const atual = progresso.current_step;
  if (atual === "boas_vindas" || etapas.includes(atual)) return atual;
  return depoisDe(atual, etapas);
}

/** O convite ao abrir o Painel: uma vez só, a quem parou no meio. Quem não começou não é puxado. */
export const convidaAVoltar = (progresso: Progresso) =>
  !progresso.finished && !progresso.resume_seen && temProgresso(progresso);

/** Chegando direto à etapa do Cofre, como na volta da página dele: pronto, ela já está feita. */
export const cofreJaFeito = (progresso: Progresso, tela: Tela, naChegada: Tela | null) =>
  tela === "cofre" && naChegada === "cofre" && !progresso.completed_steps.includes("cofre");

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

/** Parada, conectando ou desconectando não conta como conectada. */
const PRONTAS = new Set(["conectado", "conectado_em_parte", "atualizacao_atrasada"]);
type ComSituacao = { situacao: string };
export const contasProntas = <Conta extends ComSituacao>(contas: readonly Conta[]) =>
  contas.filter(({ situacao }) => PRONTAS.has(situacao));

/** A linha das contas na revisão: só o que a conta deu. */
export function resumoDasContas(contas: readonly ComSituacao[]) {
  const prontas = contasProntas(contas).length;
  if (prontas) return prontas === 1 ? "1 conta conectada" : `${prontas} contas conectadas`;
  const alguma = (situacao: string) => contas.some((conta) => conta.situacao === situacao);
  if (alguma("precisa_reconectar")) return "Precisa reconectar";
  if (alguma("conectando")) return "Conectando…";
  return alguma("desconectando") ? "Desconectando…" : "Conectar quando quiser";
}

/** As três áreas de uma conta Google e o que cada uma pode. */
const ACESSOS = [
  { nome: "Agenda", consultar: /^consultar_eventos$/, alterar: /^alterar_eventos$/ },
  { nome: "Gmail", consultar: /^consultar_gmail$/, alterar: /^enviar_gmail$/ },
  { nome: "Drive", consultar: /^consultar_drive/, alterar: /^alterar_drive/ },
];

export function acessosDaConta(
  permissoes: readonly { id: string; concedida: boolean; desligada?: boolean | undefined }[],
) {
  return ACESSOS.filter((area) =>
    permissoes.some(({ id }) => area.consultar.test(id) || area.alterar.test(id)),
  ).map((area) => {
    const tem = (padrao: RegExp) =>
      permissoes.some((item) => item.concedida && !item.desligada && padrao.test(item.id));
    const acesso = tem(area.alterar) ? "Alterar" : tem(area.consultar) ? "Consultar" : "Sem acesso";
    return { nome: area.nome, acesso };
  });
}
