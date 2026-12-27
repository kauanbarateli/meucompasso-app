import { criarApiDoTimbro } from "@app/reunioes/servidor";
import { fonteDeOcorrenciasDeTranscricao } from "../../../../../servidor/fonte-de-transcricao.ts";
import { montagem } from "../../../../../servidor/montagem.ts";

const tratar = (pedido: Request) => {
  const { fontes, aoChegarTranscricao } = montagem();
  return criarApiDoTimbro(fontes, {
    recebimentoAtivo: process.env.TIMBRO_RECEBIMENTO !== "desligado",
    fonteDeOcorrencias: fonteDeOcorrenciasDeTranscricao,
    aoChegarTranscricao,
  }).tratar(pedido);
};

export const GET = tratar;
export const PUT = tratar;
export const DELETE = tratar;
