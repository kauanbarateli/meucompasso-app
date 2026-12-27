/** Nome, e-mail e fuso de quem está na sessão. */
import type { Consulta } from "@app/servidor/modulo";
import { sql } from "kysely";
import { semEntrada } from "../contrato.ts";
import type { MinhaConta } from "../dominio.ts";
import { contaJaLida } from "./fuso-da-conta.ts";

interface Linhas {
  perfil: { name: string; email: string | null } | undefined;
  confirmado: boolean;
  trocaPendente: boolean;
  fuso: MinhaConta["fuso"];
}

export const minhaConta: Consulta<object, Linhas> = {
  capacidade: "conta.ler",
  entrada: semEntrada,
  async carregar(contexto) {
    const { banco, fuso, titular } = contexto;
    // Pela transação da pessoa: outra conexão, segurando esta, travaria com muita gente junta.
    // A consulta também alimenta fusoDaConta sem outra leitura da linha da conta.
    const { rows } = await sql<
      NonNullable<Linhas["perfil"]> & {
        version: number;
        timezone: string;
        declined_timezones: string[];
        confirmado: boolean;
        troca_pendente: boolean;
      }
    >`SELECT p.name, p.email, a.version, a.timezone, a.declined_timezones,
      current_owner_email_confirmed() AS confirmado,
      current_owner_email_change_pending() AS troca_pendente
      FROM current_owner_profile() p JOIN accounts a ON a.owner_id = ${titular}`.execute(banco);
    const linha = rows[0];
    if (!linha) return { perfil: undefined, confirmado: false, trocaPendente: false, fuso };
    const { name, email, confirmado, troca_pendente, ...conta } = linha;
    contaJaLida.set(contexto, conta);
    return { perfil: { name, email }, confirmado, trocaPendente: troca_pendente, fuso };
  },
  montar: ({ perfil, confirmado, trocaPendente, fuso }): MinhaConta | null =>
    perfil
      ? {
          nome: perfil.name,
          email: perfil.email,
          emailConfirmado: confirmado,
          trocaEmailPendente: trocaPendente,
          fuso,
        }
      : null,
};
