import { montagem } from "../../../../../servidor/montagem.ts";

export const GET = (pedido: Request) => montagem().apiDeExportacao(pedido);
export const POST = (pedido: Request) => montagem().apiDeExportacao(pedido);
