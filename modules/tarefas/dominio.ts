/** Regras puras de tarefas: o que se recusa e o que a lista e o bloco de hoje mostram. */
import type { ComandoDeTeclado } from "@app/base/comandos";
import type { Id } from "@app/base/identificadores";
import {
  type DiaCivil,
  diaCivil,
  diaCivilDe,
  type Fuso,
  type Instante,
  instante,
  somarDias,
} from "@app/base/tempo";
import { selecionarPrioridadesDoDia } from "@app/painel/dominio";

export const SITUACOES = ["open", "in_progress", "paused", "done", "cancelled"] as const;
export type Situacao = (typeof SITUACOES)[number];
/** As que ainda pedem atenção. */
export const SITUACOES_ABERTAS: readonly Situacao[] = ["open", "in_progress", "paused"];
export type AcaoDaTarefa = "iniciar" | "pausar" | "cancelar" | "concluir" | "reabrir";

/** As mudanças de situação são explícitas; uma passagem inválida não muda o registro. */
export function transicaoDaTarefa(situacao: Situacao, acao: AcaoDaTarefa): Situacao | null {
  const ativa = situacao === "open" || situacao === "in_progress" || situacao === "paused";
  if (acao === "iniciar" && (situacao === "open" || situacao === "paused")) return "in_progress";
  if (acao === "pausar" && situacao === "in_progress") return "paused";
  if (acao === "cancelar" && ativa) return "cancelled";
  if (acao === "concluir" && ativa) return "done";
  if (acao === "reabrir" && (situacao === "done" || situacao === "cancelled")) return "open";
  return null;
}

/** Quem já está no destino passa: repetir o pedido não é erro. */
export function recusaDaSituacao(
  atual: Situacao | undefined,
  acao: AcaoDaTarefa,
  destino: Situacao,
) {
  if (!atual || atual === destino || transicaoDaTarefa(atual, acao) === destino) return null;
  return { code: "situacao_invalida", message: "Essa mudança de situação não está disponível." };
}

/** A data da conclusão é a da primeira vez que a tarefa ficou concluída, e some ao reabrir. */
export function conclusaoDaTarefa(
  anterior: Instante | null,
  situacao: Situacao,
  agora: Instante,
): Instante | null {
  return situacao === "done" ? (anterior ?? agora) : null;
}

/** Sem dia não há hora: tirar o prazo tira a hora junto, mesmo que o pedido não a cite. */
export function ajusteDaHora(campos: { due_on?: unknown; due_time?: unknown }) {
  return campos.due_on === null && campos.due_time === undefined ? { due_time: null } : {};
}

const GRUPOS = ["atrasadas", "hoje", "proximas", "sem_data", "concluidas_antes"] as const;
export type GrupoDeTarefas = (typeof GRUPOS)[number];

function grupoDaTarefa(tarefa: Tarefa, hoje: DiaCivil, fuso: Fuso): GrupoDeTarefas | null {
  if (tarefa.status === "cancelled" || tarefa.deleted_at) return null;
  if (!tarefa.due_on) return "sem_data";
  if (tarefa.due_on === hoje) return "hoje";
  if (tarefa.due_on > hoje) return "proximas";
  if (tarefa.status !== "done") return "atrasadas";
  return tarefa.completed_at && diaCivilDe(tarefa.completed_at, fuso) === hoje
    ? "hoje"
    : "concluidas_antes";
}

/** O prazo é comparado com o dia da conta; os grupos vazios não aparecem. */
export function agruparTarefas(linhas: readonly Tarefa[], hoje: DiaCivil, fuso: Fuso) {
  const grupos = new Map(GRUPOS.map((grupo) => [grupo, [] as Tarefa[]]));
  for (const tarefa of montarListaDeTarefas(linhas).tarefas) {
    const grupo = grupoDaTarefa(tarefa, hoje, fuso);
    if (grupo) grupos.get(grupo)?.push(tarefa);
  }
  return [...grupos].flatMap(([grupo, tarefas]) => (tarefas.length ? [{ grupo, tarefas }] : []));
}

export function podeExcluirTarefa(excluidaEm: Instante | null): boolean {
  return excluidaEm === null;
}

/** Quantos dias a tarefa excluída fica guardada e ainda volta. */
export const DIAS_DAS_EXCLUIDAS = 30;
const PRAZO_DAS_EXCLUIDAS = DIAS_DAS_EXCLUIDAS * 24 * 60 * 60 * 1000;

/** O prazo é contado a partir do instante da exclusão, com o relógio recebido da casca. */
export function podeRestaurarTarefa(excluidaEm: Instante | null, agora: Instante): boolean {
  if (!excluidaEm) return false;
  const idade = Date.parse(agora) - Date.parse(excluidaEm);
  return idade >= 0 && idade < PRAZO_DAS_EXCLUIDAS;
}

/** Só vale o que foi excluído depois deste instante. */
export function limiteDasExcluidas(agora: Instante): Instante {
  return instante(new Date(Date.parse(agora) - PRAZO_DAS_EXCLUIDAS).toISOString());
}

/** Editar na mesma restauração só vale enquanto a tarefa segue excluída. */
export function recusaDaRestauracaoEditada(excluida: boolean) {
  return excluida ? null : { code: "versao_antiga", message: "A tarefa mudou. Confira novamente." };
}

export interface Tarefa {
  id: Id;
  version: number;
  title: string;
  description: string;
  due_on: DiaCivil | null;
  due_time?: string | null;
  deleted_at?: Instante | null;
  completed_at?: Instante | null;
  position?: string | null;
  status: Situacao;
  source?:
    | {
        id: string;
        name: string;
        original_status: string;
        pending?: boolean | undefined;
        move_command?: string | undefined;
        space?: string | undefined;
        list?: string | undefined;
        url?: string | null | undefined;
        /** A origem já não alcança a tarefa: o que se vê é o último que veio dela. */
        outdated?: boolean | undefined;
      }
    | undefined;
}

/** Projeção de uma origem: a identidade externa e sua situação continuam sob o domínio dela. */
export interface TarefaDeOrigem {
  tarefa: Tarefa;
  origem: {
    id: string;
    nome: string;
    situacaoOriginal: string;
    comandoDeOrdem?: string;
    detalhe?: { space: string; list: string; url: string | null; pending?: boolean };
  };
}

export interface ListaDeTarefas {
  tarefas: Tarefa[];
}

/** A linha que o bloco de hoje lê: a data da conclusão decide quem continua nele. */
export interface TarefaDoDia extends Tarefa {
  completed_at: Instante | null;
}

export interface TarefaDeHoje extends TarefaDoDia {
  atrasada: boolean;
}

export interface LinhasDeHoje {
  /** O dia da conta no momento em que as linhas foram lidas. */
  hoje: DiaCivil;
  /** Vai junto para a tela calcular o dia na hora de salvar, mesmo aberta depois da meia-noite. */
  fuso: Fuso;
  tarefas: readonly TarefaDoDia[];
  indisponiveis?: readonly string[] | undefined;
}

export interface TarefasDeHoje {
  hoje: DiaCivil;
  fuso: Fuso;
  /** As de antes de hoje, em aberto ou concluídas hoje, e depois as de hoje. */
  tarefas: TarefaDeHoje[];
  abertas: number;
  /** As de hoje já concluídas e as atrasadas concluídas hoje. */
  concluidas: number;
  /** As origens de fora que não puderam ser lidas: as tarefas delas faltam aqui (ADR 0045). */
  indisponiveis?: readonly string[] | undefined;
}

export type EscolhaDePrazo = "hoje" | "amanha" | "sem_data";

export function prazoDaEscolha(escolha: EscolhaDePrazo, hoje: DiaCivil): DiaCivil | null {
  if (escolha === "sem_data") return null;
  return escolha === "hoje" ? hoje : somarDias(hoje, 1);
}

/** Recebe só os campos que o comando traz. O motivo nunca repete o que a pessoa escreveu. */
export function recusaDaTarefa(campos: {
  title?: string;
  description?: string;
  due_on?: string | null;
}): string | null {
  if (campos.title !== undefined && !campos.title.trim()) {
    return "O título não pode ficar em branco.";
  }
  if (campos.due_on) {
    try {
      diaCivil(campos.due_on);
    } catch {
      return "Essa data não existe.";
    }
  }
  return null;
}

/** Por dia e hora, sem prazo ou hora no fim. O identificador desempata. */
export function montarListaDeTarefas<T extends Tarefa>(linhas: readonly T[]): { tarefas: T[] } {
  const chave = (tarefa: Tarefa) =>
    `${tarefa.due_on ?? "9999-99-99"} ${tarefa.due_time ?? "99:99"} ${tarefa.id}`;
  return { tarefas: [...linhas].sort((a, b) => (chave(a) < chave(b) ? -1 : 1)) };
}

/**
 * A ordem não depende da situação: concluir e reabrir não tiram o item do lugar. A atrasada
 * concluída fica até o dia virar no fuso da conta.
 */
export function montarTarefasDeHoje({
  hoje,
  fuso,
  tarefas,
  indisponiveis,
}: LinhasDeHoje): TarefasDeHoje {
  const doBloco = tarefas.flatMap((tarefa) => {
    const grupo = grupoDaTarefa(tarefa, hoje, fuso);
    if (grupo !== "hoje" && grupo !== "atrasadas") return [];
    return [{ ...tarefa, atrasada: grupo === "atrasadas" }];
  });
  const abertas = doBloco.filter((tarefa) => tarefa.status !== "done").length;
  return {
    hoje,
    fuso,
    // O prazo das de antes é anterior a hoje, então a ordem por prazo já as põe na frente.
    tarefas: montarListaDeTarefas(doBloco).tarefas,
    abertas,
    concluidas: doBloco.length - abertas,
    ...(indisponiveis?.length && { indisponiveis }),
  };
}

/** A fração do Painel conta apenas as conclusões feitas no dia da conta. */
export function contarConcluidasHoje(dados: TarefasDeHoje): number {
  return dados.tarefas.filter(
    (tarefa) =>
      tarefa.status === "done" &&
      tarefa.completed_at !== null &&
      diaCivilDe(tarefa.completed_at, dados.fuso) === dados.hoje,
  ).length;
}

export const COLUNAS_DO_QUADRO = ["open", "in_progress", "done"] as const;
export type ColunaDoQuadro = (typeof COLUNAS_DO_QUADRO)[number];

export type TarefaNoQuadro = Pick<Tarefa, "id" | "status" | "deleted_at" | "position">;

export interface MovimentoDoQuadro {
  coluna: ColunaDoQuadro;
  antesDe: Id | null;
}

export function colunaDoQuadro(situacao: Situacao): ColunaDoQuadro | null {
  if (situacao === "cancelled") return null;
  return situacao === "paused" ? "in_progress" : situacao;
}

/** Dentro da coluna de trabalho, mudar a ordem não tira a pausa. */
export function situacaoDoMovimento(situacao: Situacao, destino: ColunaDoQuadro): Situacao | null {
  const origem = colunaDoQuadro(situacao);
  if (!origem) return null;
  return origem === destino ? situacao : destino;
}

const chaveDoQuadro = (tarefa: TarefaNoQuadro) => tarefa.position ?? tarefa.id.replaceAll("-", "");
const compararChaves = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function ordenarColunaDoQuadro<T extends TarefaNoQuadro>(
  tarefas: readonly T[],
  coluna: ColunaDoQuadro,
): T[] {
  return tarefas
    .filter((tarefa) => !tarefa.deleted_at && colunaDoQuadro(tarefa.status) === coluna)
    .sort(
      (a, b) => compararChaves(chaveDoQuadro(a), chaveDoQuadro(b)) || compararChaves(a.id, b.id),
    );
}

const LIMITE_DA_POSICAO = 0xffffffffffffffffffffffffffffffffn;
const PASSO_DA_POSICAO = 1n << 64n;
const valorDaPosicao = (tarefa: TarefaNoQuadro) => BigInt(`0x${chaveDoQuadro(tarefa)}`);
const escreverPosicao = (valor: bigint) => valor.toString(16).padStart(32, "0");

/** A âncora pode ter mudado de coluna antes do recibo. Nesse caso o cartão vai para o fim. */
export function planejarOrdemNoQuadro(
  tarefas: readonly TarefaNoQuadro[],
  movida: Id,
  { coluna, antesDe }: MovimentoDoQuadro,
): { id: Id; position: string }[] {
  const naColuna = ordenarColunaDoQuadro(tarefas, coluna).filter(({ id }) => id !== movida);
  const alvo = antesDe ? naColuna.findIndex(({ id }) => id === antesDe) : -1;
  const indice = alvo < 0 ? naColuna.length : alvo;
  const esquerda = naColuna[indice - 1];
  const direita = naColuna[indice];
  const anterior = esquerda ? valorDaPosicao(esquerda) : 0n;
  const seguinte = direita ? valorDaPosicao(direita) : LIMITE_DA_POSICAO;
  if (!direita && anterior + PASSO_DA_POSICAO < LIMITE_DA_POSICAO) {
    return [{ id: movida, position: escreverPosicao(anterior + PASSO_DA_POSICAO) }];
  }
  if (seguinte - anterior > 1n) {
    return [{ id: movida, position: escreverPosicao((anterior + seguinte) / 2n) }];
  }

  // Chaves antigas são virtuais. Só numa coluna sem espaço se materializam novas chaves para ela.
  const ordem = naColuna.map(({ id }) => id);
  ordem.splice(indice, 0, movida);
  const passo = LIMITE_DA_POSICAO / BigInt(ordem.length + 1);
  return ordem.map((id, i) => ({ id, position: escreverPosicao(BigInt(i + 1) * passo) }));
}

/** O que a tela pede ao mover um cartão. */
export interface PedidoDeMovimento {
  source_column: ColunaDoQuadro;
  column: ColunaDoQuadro;
  before_id: string | null;
}

/** Uma redistribuição toca no máximo 500 cartões da coluna de destino. */
export const LIMITE_DA_REDISTRIBUICAO = 500;
export const RECUSA_DO_MOVIMENTO = {
  code: "situacao_invalida",
  message: "Essa tarefa não pode ser movida.",
} as const;

export function recusaDaRedistribuicao(posicoes: readonly unknown[] | null) {
  if (!posicoes || posicoes.length <= LIMITE_DA_REDISTRIBUICAO) return null;
  return {
    code: "limite_redistribuicao",
    message: "Esta coluna tem cartões demais para reorganizar de uma vez.",
  };
}

/** Na mesma coluna a situação fica como está, mesmo que o cartão já tenha mudado de coluna. */
export function situacaoAposMovimento(
  atual: Situacao,
  { source_column, column }: Pick<PedidoDeMovimento, "source_column" | "column">,
): Situacao | null {
  return source_column === column ? atual : situacaoDoMovimento(atual, column);
}

/** O cartão saiu da coluna de onde a pessoa o puxou e também não está na de destino. */
export function conflitoDoMovimento(
  atual: unknown,
  { source_column, column }: Pick<PedidoDeMovimento, "source_column" | "column">,
): boolean {
  if (source_column === column) return false;
  if (atual !== "open" && atual !== "in_progress" && atual !== "paused" && atual !== "done")
    return false;
  const coluna = colunaDoQuadro(atual);
  return coluna !== source_column && coluna !== column;
}

export function planejarMovimentoDoQuadro(
  linhas: readonly TarefaNoQuadro[],
  id: Id,
  pedido: PedidoDeMovimento,
) {
  const atual = linhas.find((linha) => linha.id === id);
  if (!atual) return null;
  return planejarOrdemNoQuadro(linhas, id, {
    coluna:
      pedido.source_column === pedido.column
        ? (colunaDoQuadro(atual.status) ?? pedido.column)
        : pedido.column,
    antesDe: pedido.before_id as Id | null,
  });
}

/** Seleção comum para a consulta do serviço e a cópia local. */
export function montarTarefasDoSeuDia(
  tarefas: readonly TarefaDoDia[],
  agora: Instante,
  fuso: Fuso,
) {
  const itens = tarefas.flatMap((tarefa) => {
    if (
      !tarefa.due_on ||
      tarefa.deleted_at ||
      tarefa.status === "done" ||
      tarefa.status === "cancelled"
    )
      return [];
    return [
      {
        id: tarefa.id,
        registro: `tarefa:${tarefa.id}`,
        titulo: tarefa.title,
        dia: tarefa.due_on,
        hora: tarefa.due_time ?? null,
        tarefa,
      },
    ];
  });
  return selecionarPrioridadesDoDia(itens, agora, fuso, 6).map(({ tarefa }) => ({
    ...tarefa,
    due_time: tarefa.due_time ?? null,
  }));
}

/** Os comandos pelo teclado desta área. */
export const COMANDOS_DAS_TAREFAS: readonly ComandoDeTeclado[] = [
  {
    id: "tarefas.nova",
    modulo: "tarefas",
    nome: "Nova tarefa",
    icone: "tarefas",
    atalho: "Alt+Shift+KeyT",
    tela: "/tarefas",
  },
  {
    id: "tarefas.concluir",
    modulo: "tarefas",
    nome: "Concluir ou reabrir a tarefa em foco",
    icone: "tarefas",
    atalho: "Alt+Shift+Enter",
    noFoco: true,
  },
  {
    id: "tarefas.alternar",
    modulo: "tarefas",
    nome: "Alternar entre Lista e Quadro",
    icone: "painel",
    atalho: "Alt+Shift+KeyQ",
    tela: "/tarefas",
  },
];
