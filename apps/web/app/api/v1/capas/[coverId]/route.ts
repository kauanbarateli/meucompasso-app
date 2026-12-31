import { openLibraryDoAmbiente, tratarCapa } from "../../../../../servidor/capas.ts";
import { montagem } from "../../../../../servidor/montagem.ts";

const tratar = async (pedido: Request, { params }: { params: Promise<{ coverId: string }> }) =>
  tratarCapa(pedido, await params, montagem().fontes, openLibraryDoAmbiente());

export const GET = tratar;
