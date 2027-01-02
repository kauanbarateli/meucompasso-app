/** O fuso guardado, o que a pessoa já recusou e o que é preciso para trocar. */
import type { Consulta, Contexto } from "@app/servidor/modulo";
import { semEntrada } from "../contrato.ts";
import { type FusoDaConta, regiaoConhecida } from "../dominio.ts";
import { linhaDaConta } from "./entidade.ts";

type LinhaDoFuso = Pick<
  NonNullable<Awaited<ReturnType<typeof linhaDaConta>>>,
  "version" | "timezone" | "declined_timezones"
>;

/**
 * A linha que outra consulta já trouxe nesta transação. Na primeira pintura, `minhaConta` e esta
 * vão juntas, e a conta se lê uma vez só.
 */
export const contaJaLida = new WeakMap<Contexto, LinhaDoFuso>();

export const fusoDaConta: Consulta<object, FusoDaConta | null> = {
  soNoAplicativo: true,
  entrada: semEntrada,
  async carregar(contexto) {
    const linha = contaJaLida.get(contexto) ?? (await linhaDaConta(contexto));
    if (!linha) return null;
    return {
      id: contexto.titular,
      version: linha.version,
      // Como está guardado, mesmo que o sistema já não o reconheça: a tela precisa dizer qual é.
      fuso: linha.timezone,
      reconhecido: regiaoConhecida(linha.timezone) !== null,
      recusados: linha.declined_timezones,
    };
  },
  montar: (linha) => linha,
};
