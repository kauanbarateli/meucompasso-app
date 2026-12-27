/** Nome, e-mail e fuso de quem está na sessão. */
import type { Consulta } from "@app/servidor/modulo";
import { sql } from "kysely";
import { semEntrada } from "../contrato.ts";
import type { MinhaConta } from "../dominio.ts";
import { APARENCIA_INICIAL_DO_SERVICO, lerAparencia } from "./aparencia-servidor.ts";

interface Linhas {
  perfil: { name: string; email: string } | undefined;
  fuso: MinhaConta["fuso"];
  aparencia: MinhaConta["aparencia"];
}

export const minhaConta: Consulta<object, Linhas> = {
  capacidade: "conta.ler",
  entrada: semEntrada,
  async carregar(contexto) {
    const { banco, fuso } = contexto;
    // Pela transação da pessoa: outra conexão, segurando esta, travaria com muita gente junta.
    const { rows } = await sql<NonNullable<Linhas["perfil"]>>`
      SELECT name, email FROM current_owner_profile()`.execute(banco);
    const linha = await lerAparencia(contexto);
    const aparencia = linha
      ? {
          theme: linha.theme,
          transparency: linha.transparency,
          reduce_motion: linha.reduce_motion,
          version: linha.version,
        }
      : APARENCIA_INICIAL_DO_SERVICO;
    return { perfil: rows[0], fuso, aparencia };
  },
  montar: ({ perfil, fuso, aparencia }): MinhaConta | null =>
    perfil ? { nome: perfil.name, email: perfil.email, fuso, aparencia } : null,
};
