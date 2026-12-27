import { criarApiDoTimbro } from "@app/reunioes/servidor";
import { fonteDeOcorrenciasDeTranscricao } from "../../../../../servidor/fonte-de-transcricao.ts";
import { montagem } from "../../../../../servidor/montagem.ts";

const tratar = (pedido: Request) =>
  criarApiDoTimbro(montagem().fontes, {
    recebimentoAtivo: process.env.TIMBRO_RECEBIMENTO !== "desligado",
    fonteDeOcorrencias: fonteDeOcorrenciasDeTranscricao,
  }).tratar(pedido);

export const GET = tratar;
export const PUT = tratar;
export const DELETE = tratar;
