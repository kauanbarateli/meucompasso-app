/**
 * O que vale para toda chamada ao Drive: nenhuma transação aberta, e o que a recusa dele muda.
 * O 401 faz a conta pedir reconexão; o limite de chamadas pede espera, e não apaga nada.
 */
import type { Id } from "@app/base/identificadores";
import { CredencialDoDriveRejeitada, EsperaPedidaPeloDrive } from "@app/conectores/google/drive";
import { Recusa } from "@app/servidor/api";
import type { Ler } from "@app/servidor/modulo";
import type { z } from "zod";
import { informarOcorrencia } from "./ciclo.ts";
import type { FontesDoModulo } from "./fontes.ts";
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

/**
 * A origem recusou o acesso: a conta passa a pedir reconexão, se a autorização ainda é aquela.
 * Não conseguindo gravar, a próxima chamada recusada tenta de novo.
 */
export async function marcarRecusada(
  fontes: FontesDoModulo,
  gravar: Ler,
  conexao: Id,
  geracao: number,
) {
  await gravar((contexto) =>
    informarOcorrencia(fontes, contexto, conexao, geracao, {
      tipo: "perdeu_autorizacao",
      motivo: "recusada",
    }),
  ).catch(() => {});
}
