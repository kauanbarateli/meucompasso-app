/**
 * O que um conector entrega para o ciclo de operação externa confirmada (ADR 0020). O conector
 * só fala com a origem: quem decide se chama, quando confere e o que vale como prova é o serviço.
 */

export interface PedidoExterno {
  /**
   * Única: reúne a conta do aplicativo, a conta conectada, o destino, a operação e a revisão. É
   * a chave contra repetição da origem, quando ela tiver uma, e é por ela que `conferir` reconhece
   * o que este pedido gravou. Gravação de outra chave não prova nada.
   */
  chave: string;
  tipo: string;
  /** A conta do aplicativo, para o conector buscar a credencial. Nunca vai à origem. */
  titular: string;
  /** A conta conectada. */
  conta: string;
  /** O identificador na origem. */
  alvo: string;
  mudancas: readonly { campo: string; antes: string | null; depois: string | null }[];
  /** A versão que a pessoa viu. A origem que mudou desde então não é sobrescrita. */
  versaoObservada: string | null;
  /** Quando a execução foi registrada, para comparar evidência posterior na origem. */
  chamadoEm?: string | null;
}

/**
 * Respostas em que a origem disse o que fez. Fora a primeira, todas afirmam que nada foi
 * gravado: se o conector não tem certeza disso, ele lança, e a operação fica incerta.
 */
export type RespostaExterna =
  | { situacao: "feito" }
  | { situacao: "versao_mudou"; versao: string; atual: Record<string, string | null> }
  | { situacao: "nao_enviado"; motivo: "anexo_indisponivel" | "mensagem_invalida" }
  | { situacao: "sem_permissao" }
  | { situacao: "recusado"; motivo: "list_changed" | "rejected" }
  /** `semResposta`: a origem não respondeu antes do envio. Adia igual, mas ninguém pediu espera. */
  | { situacao: "limite_de_uso"; esperarSegundos: number; semResposta?: true };

export type Conferencia =
  { situacao: "encontrado" } | { situacao: "nada_mudou" } | { situacao: "nao_da_para_provar" };

export interface Conector {
  provedor: string;
  /**
   * Até quanto tempo depois de a chamada acabar sem resposta a origem ainda pode gravar. O
   * serviço soma a isso o prazo de início e o tempo da chamada antes de aceitar a ausência como
   * prova. Zero: a origem grava antes de a chamada acabar, ou nunca. Nulo: não há limite
   * conhecido, e a ausência nunca prova.
   */
  gravaAteMs: number | null;
  /** A confirmação vinda de um app do Mac abaixo desta versão é recusada. Ausente: qualquer um. */
  appMinimo?: string;
  /**
   * Chama a origem uma vez, sem nova tentativa por conta própria. Lançar, ou não voltar antes
   * de o sinal abortar, quer dizer que a resposta se perdeu.
   */
  executar(pedido: PedidoExterno, sinal: AbortSignal): Promise<RespostaExterna>;
  /** Só lê a origem para renovar a proposta; nunca chama uma escrita. */
  revalidar?(pedido: PedidoExterno, sinal: AbortSignal): Promise<RespostaExterna>;
  /** Só lê. */
  conferir(pedido: PedidoExterno, sinal: AbortSignal): Promise<Conferencia>;
}
