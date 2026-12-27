import { montagem } from "../../../../../servidor/montagem.ts";
import { criarRotaDaPreviaDeExtrato } from "../../../../../servidor/previa-de-extrato.ts";

export const POST = (pedido: Request) => criarRotaDaPreviaDeExtrato(montagem().fontes)(pedido);
