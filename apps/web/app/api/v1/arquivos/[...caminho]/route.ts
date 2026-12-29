import { apiDeArquivos } from "../../../../../servidor/arquivos.ts";

export const GET = (pedido: Request) => apiDeArquivos().tratar(pedido);
export const POST = (pedido: Request) => apiDeArquivos().tratar(pedido);
