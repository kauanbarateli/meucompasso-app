/** Nome, e-mail e fuso de quem está na sessão. */
import type { Consulta } from "@app/servidor/modulo";
import { sql } from "kysely";
import { semEntrada } from "../contrato.ts";
import type { MinhaConta } from "../dominio.ts";

interface Linhas {
  perfil: { name: string; email: string } | undefined;
  fuso: MinhaConta["fuso"];
}

export const minhaConta: Consulta<object, Linhas> = {
  capacidade: "conta.ler",
  entrada: semEntrada,
  async carregar({ banco, fuso }) {
    // Pela transação da pessoa: outra conexão, segurando esta, travaria com muita gente junta.
    const { rows } = await sql<NonNullable<Linhas["perfil"]>>`
      SELECT COALESCE(p.display_name, i.name) AS name, i.email
      FROM current_owner_profile() i LEFT JOIN account_profiles p
        ON p.owner_id = current_owner_id()`.execute(banco);
    return { perfil: rows[0], fuso };
  },
  montar: ({ perfil, fuso }): MinhaConta | null =>
    perfil ? { nome: perfil.name, email: perfil.email, fuso } : null,
};
