/**
 * Capa online de um livro (ADR 0147). O serviço guarda só o número na Open Library.
 * A foto privada é independente (ADR 0149).
 */

export interface PedidoDeCapa {
  title?: string | undefined;
  author?: string | undefined;
  isbn?: string | undefined;
}

export interface CapaAchada {
  cover_id: number;
  title: string;
  author: string | null;
  year: number | null;
}

/** Quem procura capas. O serviço de fora chega por aqui, e sem ele a busca fica desligada. */
export interface CatalogoDeCapas {
  procurar(pedido: PedidoDeCapa): Promise<readonly CapaAchada[]>;
}

export const enderecoDaCapa = (coverId: number) => `/api/v1/capas/${coverId}`;

/** O endereço pronto para a tela, na mesma leitura do livro. */
export const comCapa = <Livro extends { cover_id: number | null }>(livro: Livro) => ({
  ...livro,
  capa: livro.cover_id === null ? null : enderecoDaCapa(livro.cover_id),
});
