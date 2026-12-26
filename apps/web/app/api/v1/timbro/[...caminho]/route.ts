import { criarApiDoTimbro } from "@app/reunioes/servidor";
import { montagem } from "../../../../../servidor/montagem.ts";

const tratar = (pedido: Request) => criarApiDoTimbro(montagem().fontes).tratar(pedido);

export const GET = tratar;
export const PUT = tratar;
export const DELETE = tratar;
