/**
 * A porta de dados: é por ela que a tela lê e escreve, sem saber se há rede. Cada casca
 * entrega o próprio adaptador.
 */
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Relogio } from "@app/base/relogio";
import type { Instante } from "@app/base/tempo";

/** O que a tela mostrava e o que quer que passe a valer. */
export interface Comando {
  command: string;
  entity_id: string;
  /** A versão que a pessoa via. Nula na criação. */
  observed_version: number | null;
  /** Por campo, o valor visto e o novo. Na criação só há o novo. */
  changes: Record<string, { seen?: unknown; next: unknown }>;
}

/** O envelope de `sync/v1`. Nasce uma vez e é reenviado igual até haver recibo. */
export interface Operacao extends Comando {
  contract: "sync/v1";
  operation_id: string;
  after: string | null;
  created_at: Instante;
}

export interface Recibo {
  operation_id: string;
  entity_id: string;
  result: "applied" | "conflict" | "rejected";
  code: string | null;
  message: string | null;
  version: number | null;
  /** Nulo quando o pedido já estava cumprido e nada foi gravado. */
  change_number?: number | null;
}

/**
 * Consultas cujos parâmetros não devem aparecer no endereço. Vão por POST, no corpo, porque o
 * endereço fica em registro de acesso e em histórico.
 */
export const CONSULTAS_NO_CORPO: ReadonlySet<string> = new Set([
  "buscar",
  "transcricaoDaOcorrencia",
  "navegarDriveGoogle",
  "historicoDeDelegacoesDoProjeto",
  "procurarNoClickUp",
  "tarefaNoClickUp",
  "leituraAgendaGoogle",
  "configuracaoCriacaoClickUp",
  "pessoasComentarioClickUp",
  "previaDoPlano",
  "previaDaRegra",
  "pesquisarGmail",
  "mensagemGmail",
  "metadadosDaCopiaDoGoogle",
  "perguntaLivre",
  "procurarCapas",
]);

/**
 * Das de cima, as que o serviço responde falando com um provedor na hora: demoram mais, só existem com
 * internet e a tela diz quando falta.
 */
export const CONSULTAS_DE_FORA: ReadonlySet<string> = new Set([
  "navegarDriveGoogle",
  "historicoDeDelegacoesDoProjeto",
  "procurarNoClickUp",
  "tarefaNoClickUp",
  "leituraAgendaGoogle",
  "configuracaoCriacaoClickUp",
  "pessoasComentarioClickUp",
  "pesquisarGmail",
  "mensagemGmail",
  "metadadosDaCopiaDoGoogle",
  "perguntaLivre",
  "procurarCapas",
]);

export interface OpcoesDaConsulta {
  /** Cancela a leitura quando deixa de ser visível. */
  sinal?: AbortSignal;
  /** Usada quando a resposta decide se uma gravação pode seguir. */
  somenteServico?: boolean;
}

export interface PortaDeDados {
  /** A conta para a qual a porta foi montada. O que a tela guarda no aparelho fica preso a ela. */
  readonly conta: string;
  consultar(
    nome: string,
    parametros?: Record<string, string>,
    opcoes?: OpcoesDaConsulta,
  ): Promise<unknown>;
  /** Leitura sem escrita quando a entrada precisa viajar no corpo, sem endereço nem fila. */
  consultarComCorpo?(nome: string, entrada: unknown): Promise<unknown>;
  /** Lança `FalhaDeDados` quando não há recibo. */
  enviar(operacao: Operacao): Promise<Recibo>;
  /** Acrescenta a correção a um envio guardado sem resposta, quando a casca oferece fila. */
  corrigirEnvioGuardado?(operacao: Operacao, campos: Record<string, unknown>): Promise<void>;
}

/** Sem recibo e sem dado. Nada se sabe do efeito: a mesma operação pode ser reenviada. */
export class FalhaDeDados extends Error {
  /** `sem_resposta` ou o código estável do serviço. */
  readonly codigo: string;
  readonly pedido: string | undefined;
  /** Prazo informado pelo serviço antes de novos envios. */
  readonly esperaMs: number | undefined;

  constructor(codigo: string, mensagem: string, pedido?: string, esperaMs?: number) {
    super(pedido ? `${mensagem} Código do pedido: ${pedido}.` : mensagem);
    this.pedido = pedido;
    this.esperaMs = esperaMs;
    this.name = "FalhaDeDados";
    this.codigo = codigo;
  }
}

/** Envio sem resposta, guardado na fila da mesma conta para conferência. */
export class FalhaGuardadaNaFila extends FalhaDeDados {
  readonly entityId: string;

  constructor(entityId: string) {
    super("guardado_na_fila", "Salvo neste aparelho. Confira o envio.");
    this.entityId = entityId;
  }
}

export interface FontesDaOperacao {
  ids: GeradorDeIds;
  relogio: Relogio;
}

export function criarOperacao(comando: Comando, { ids, relogio }: FontesDaOperacao): Operacao {
  return {
    ...comando,
    contract: "sync/v1",
    operation_id: ids.novo(),
    after: null,
    created_at: relogio.agora(),
  };
}
