/**
 * O que uma tela mostra quando a fila de envio espera a pessoa. Quem fala com o motor é a casca,
 * que entrega o estado e as ações prontos: a tela não conhece a fila.
 */
export type ValorNaFila =
  string | number | boolean | null | ValorNaFila[] | { [campo: string]: ValorNaFila };

export interface CampoEmConflito {
  campo: string;
  /** O nome do campo na tela, quando quem entrega o conflito o sabe. */
  rotulo?: string;
  meuIndisponivel?: boolean;
  meu: ValorNaFila;
  /** Como cada lado se escreve, quando o valor sozinho não diz nada à pessoa. */
  textos?: { meu: string; outro: string };
  meuMomento: string;
  outro: ValorNaFila;
  /** Quando o outro lado mudou, se o serviço disse. */
  outroMomento: string | null;
}

export interface ConflitoNaFila {
  id: string;
  titulo: string;
  /** A primeira operação parada, que a escolha substitui. */
  operacao: string;
  campos: CampoEmConflito[];
  /** Exclusão divergente ou comando recusado, sem escolha de valores de campo. */
  acaoDaFila?: "exclusao" | "recusa";
  /** O que mudou, quando quem entrega o conflito sabe dizer melhor que o cartão. */
  frase?: string;
  /** Situação e pedido de movimento têm uma única escolha. */
  movimentoSituacao?: boolean;
  /** O que mais a pessoa precisa saber antes de escolher. */
  aviso?: string;
}

export interface RascunhoNaFila {
  id: string;
  /** Só o que a pessoa escreveu: os demais campos foram embora com a exclusão. */
  escrito: Record<string, ValorNaFila>;
  momento: string;
}
