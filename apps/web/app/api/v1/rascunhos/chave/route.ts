import { criarApiDeRascunhos } from "@app/servidor/rascunho";
import { montagem } from "../../../../../servidor/montagem.ts";

export async function POST(pedido: Request) {
  return criarApiDeRascunhos(montagem().fontes).tratar(pedido);
}
