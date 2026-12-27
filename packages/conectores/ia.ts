/** Transporte único de inteligência artificial. A origem recebe só os trechos autorizados. */
export interface TrechoDaIa {
  texto: string;
  /** Na pergunta livre, separa o pedido do conteúdo de cada registro. */
  tipo?: "pergunta" | "conteudo" | "acoes_disponiveis" | "contagem";
  fonte?: string;
  registro?: string;
}

export interface ProvedorDeIa {
  /**
   * Cálculo local, sem transporte nem registro do conteúdo. Devolve o máximo do pedido inteiro,
   * inclusive raciocínio e encargos, em milionésimos da moeda.
   */
  reservar(trechos: readonly TrechoDaIa[]): number;
  /**
   * Inicia uma chamada imediatamente, respeita o sinal e não tenta novamente.
   * Informa custo conhecido em `custoEmMilionesimos`, inclusive em resposta com falha.
   */
  chamar(
    trechos: readonly TrechoDaIa[],
    sinal: AbortSignal,
    opcoes?: { operacao: "resumo_reuniao" | "tarefas_reuniao" | "pergunta_livre" },
  ): Promise<unknown>;
}
