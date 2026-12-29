export interface Desafio {
  token: string;
  pergunta: string;
}

/** O que a pessoa devolve no lugar do desafio. */
export interface RespostaDoDesafio {
  token: string;
  resposta: string;
}

/**
 * A recusa do serviço como as telas da entrada a leem. Quem liga a tela ao serviço, no site ou no
 * app, traduz a sua resposta para isto. A mensagem vai para a pessoa.
 */
export class RecusaDaEntrada extends Error {
  /** O código do contrato, quando veio um. */
  readonly codigo: string | undefined;
  /** O campo a corrigir, quando é um só. */
  readonly campo: string | undefined;
  readonly desafio: Desafio | undefined;
  /** Os textos a aceitar de novo, quando a recusa é `aceite`. */
  readonly textos: Record<string, number> | undefined;

  constructor(
    mensagem: string,
    detalhes: {
      codigo?: string | undefined;
      campo?: string | undefined;
      desafio?: Desafio | undefined;
      textos?: Record<string, number> | undefined;
    } = {},
  ) {
    super(mensagem);
    this.name = "RecusaDaEntrada";
    this.codigo = detalhes.codigo;
    this.campo = detalhes.campo;
    this.desafio = detalhes.desafio;
    this.textos = detalhes.textos;
  }
}
