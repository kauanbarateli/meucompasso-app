/** Nome, e-mail e fuso de quem está na sessão. */
import type { Consulta } from "@app/servidor/modulo";
import { sql } from "kysely";
import { semEntrada } from "../contrato.ts";
import type { MinhaConta } from "../dominio.ts";

interface Linhas {
  perfil: { name: string; email: string | null } | undefined;
  confirmado: boolean;
  trocaPendente: boolean;
  fuso: MinhaConta["fuso"];
}

export const minhaConta: Consulta<object, Linhas> = {
  capacidade: "conta.ler",
  entrada: semEntrada,
  async carregar({ banco, fuso }) {
    // Pela transação da pessoa: outra conexão, segurando esta, travaria com muita gente junta.
    const { rows } = await sql<NonNullable<Linhas["perfil"]>>`
      SELECT name, email FROM current_owner_profile()`.execute(banco);
    const estado = await sql<{
      confirmado: boolean;
      troca_pendente: boolean;
    }>`SELECT current_owner_email_confirmed() AS confirmado, current_owner_email_change_pending() AS troca_pendente`.execute(
      banco,
    );
    return {
      perfil: rows[0],
      confirmado: estado.rows[0]?.confirmado === true,
      trocaPendente: estado.rows[0]?.troca_pendente === true,
      fuso,
    };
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
