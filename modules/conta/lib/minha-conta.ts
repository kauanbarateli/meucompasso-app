/** Nome, e-mail e fuso de quem está na sessão. */
import type { Consulta } from "@app/servidor/modulo";
import { sql } from "kysely";
import { semEntrada } from "../contrato.ts";
import type { MinhaConta } from "../dominio.ts";
import { contaJaLida } from "./fuso-da-conta.ts";

interface Linhas {
  perfil: { name: string; email: string } | undefined;
  fuso: MinhaConta["fuso"];
}

export const minhaConta: Consulta<object, Linhas> = {
  capacidade: "conta.ler",
  entrada: semEntrada,
  async carregar(contexto) {
    const { banco, fuso, titular } = contexto;
    // Pela transação da pessoa: outra conexão, segurando esta, travaria com muita gente junta.
    // A linha da conta vem na mesma ida, para `fusoDaConta` não pedir outra.
    const { rows } = await sql<
      NonNullable<Linhas["perfil"]> & {
        version: number;
        timezone: string;
        declined_timezones: string[];
      }
    >`
      SELECT COALESCE(p.display_name, i.name) AS name, i.email, a.version, a.timezone, a.declined_timezones
      FROM current_owner_profile() i
      JOIN accounts a ON a.owner_id = ${titular}
      LEFT JOIN account_profiles p ON p.owner_id = a.owner_id`.execute(banco);
    const linha = rows[0];
    if (!linha) return { perfil: undefined, fuso };
    const { name, email, ...conta } = linha;
    contaJaLida.set(contexto, conta);
    return { perfil: { name, email }, fuso };
  },
  montar: ({ perfil, fuso }): MinhaConta | null =>
    perfil ? { nome: perfil.name, email: perfil.email, fuso } : null,
};
