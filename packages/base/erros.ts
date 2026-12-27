/** Códigos estáveis. Quem precisar de um código novo acrescenta aqui. */
export type CodigoDeErro = "invalido" | "nao_encontrado";

export class ErroDeDominio extends Error {
  readonly codigo: CodigoDeErro;

  constructor(codigo: CodigoDeErro, mensagem: string) {
    super(mensagem);
    this.name = "ErroDeDominio";
    this.codigo = codigo;
  }
}

export function exigir(condicao: unknown, mensagem: string): asserts condicao {
  if (!condicao) throw new ErroDeDominio("invalido", mensagem);
}

/** Mesmo texto para o que não existe e para o que é de outra conta. */
export function naoEncontrado(): never {
  throw new ErroDeDominio("nao_encontrado", "Registro não encontrado.");
}
