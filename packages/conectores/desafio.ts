/** A porta de um desafio acessível; a resposta e o comprovante não identificam uma conta. */
export interface Desafio {
  token: string;
  pergunta: string;
}

export interface PortaDeDesafio {
  emitir(contexto: string, agora: number): Desafio;
  conferir(contexto: string, token: string, resposta: string, agora: number): boolean;
}
