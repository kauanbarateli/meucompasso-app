/**
 * O que vale para toda chamada ao Drive: nenhuma transação aberta, e o que a recusa dele muda.
 * O acesso vencido é renovado antes; o 401 pede a renovação, sem derrubar a conta; o limite de
 * chamadas pede espera, e não apaga nada.
 */
import type { Id } from "@app/base/identificadores";
import { CredencialDoDriveRejeitada, EsperaPedidaPeloDrive } from "@app/conectores/google/drive";
import { Recusa } from "@app/servidor/api";
import type { Ler } from "@app/servidor/modulo";
import type { z } from "zod";
import { pedirRenovacao, renovarSeVenceu } from "./ciclo.ts";
import type { FontesDoModulo } from "./fontes.ts";
import { GOOGLE } from "./google-constantes.ts";
import { chamar, type Provedor } from "./provedor.ts";

/** `chamar`, contando também o que o Drive disse ao recusar. */
export async function chamarODrive<T>(
  provedor: Provedor,
  operacao: string,
  fontes: FontesDoModulo,
  chamada: (sinal: AbortSignal) => Promise<unknown>,
  formato: z.ZodType<T>,
) {
  let recusada = false;
  let espera = false;
  const lido = await chamar(
    provedor,
    operacao,
    fontes,
    async (sinal) => {
      try {
        return await chamada(sinal);
      } catch (erro) {
        recusada ||= erro instanceof CredencialDoDriveRejeitada;
        espera ||= erro instanceof EsperaPedidaPeloDrive;
        throw erro;
      }
    },
    formato,
  );
  return { lido, recusada, espera };
}

export const esperaPedida = () =>
  new Recusa("indisponivel", "O Google pediu para esperar um pouco. Tente de novo.");

/** O acesso que o Drive recusou, para a renovação. */
export interface AcessoRecusado {
  geracao: number;
  acesso: string;
}

/** Não conseguindo gravar, a próxima chamada recusada pede de novo. */
export async function renovarRecusado(
  fontes: FontesDoModulo,
  gravar: Ler,
  conexao: Id,
  usado: AcessoRecusado,
) {
  await gravar((contexto) => pedirRenovacao(fontes, contexto, conexao, usado)).catch(() => {});
}

/** Vencido, o acesso é renovado antes de chamar. Não dando, a chamada segue com o que há. */
export async function acessoEmDia(fontes: FontesDoModulo, ler: Ler, gravar: Ler, conexao: Id) {
  try {
    await fontes.exigirConector?.(GOOGLE);
    await renovarSeVenceu(fontes, ler, gravar, conexao);
  } catch {
    /* A leitura ou a chamada seguinte diz à pessoa o que houver. */
  }
}
