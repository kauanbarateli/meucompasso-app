/** Nome, e-mail, fuso e aparência de quem está na sessão. */
import type { Consulta } from "@app/servidor/modulo";
import { sql } from "kysely";
import { semEntrada } from "../contrato.ts";
import type { MinhaConta } from "../dominio.ts";
import { APARENCIA_INICIAL_DO_SERVICO } from "./aparencia-servidor.ts";
import { contaJaLida } from "./fuso-da-conta.ts";
import { type EscolhaGuardada, menuJaLido } from "./menu-servidor.ts";

interface Linhas {
  perfil: { name: string; email: string | null } | undefined;
  confirmado: boolean;
  trocaPendente: boolean;
  fuso: MinhaConta["fuso"];
  aparencia: MinhaConta["aparencia"];
}

export const minhaConta: Consulta<object, Linhas> = {
  capacidade: "conta.ler",
  entrada: semEntrada,
  async carregar(contexto) {
    const { banco, fuso, titular } = contexto;
    // A linha da conta também alimenta as consultas adicionais da primeira pintura: fuso e menu.
    const { rows } = await sql<
      NonNullable<Linhas["perfil"]> & {
        version: number;
        timezone: string;
        declined_timezones: string[];
        confirmado: boolean;
        troca_pendente: boolean;
        theme: MinhaConta["aparencia"]["theme"] | null;
        transparency: boolean | null;
        reduce_motion: boolean | null;
        appearance_version: number | null;
        menu: EscolhaGuardada | null;
      }
    >`
      SELECT COALESCE(p.display_name, i.name) AS name, i.email,
             a.version, a.timezone, a.declined_timezones,
             ap.theme, ap.transparency, ap.reduce_motion, ap.version AS appearance_version,
             current_owner_email_confirmed() AS confirmado,
             current_owner_email_change_pending() AS troca_pendente,
             (SELECT jsonb_build_object('format', m.format, 'menu_shortcuts', m.menu_shortcuts,
                'collapsed_groups', m.collapsed_groups, 'summaries', m.summaries,
                'version', m.version)
              FROM menu_preferences m WHERE m.owner_id = a.owner_id) AS menu
      FROM current_owner_profile() i
      JOIN accounts a ON a.owner_id = ${titular}
      LEFT JOIN account_profiles p ON p.owner_id = a.owner_id
      LEFT JOIN appearance ap ON ap.owner_id = a.owner_id`.execute(banco);
    const linha = rows[0];
    if (!linha)
      return {
        perfil: undefined,
        confirmado: false,
        trocaPendente: false,
        fuso,
        aparencia: APARENCIA_INICIAL_DO_SERVICO,
      };
    contaJaLida.set(contexto, {
      version: linha.version,
      timezone: linha.timezone,
      declined_timezones: linha.declined_timezones,
    });
    menuJaLido.set(contexto, linha.menu ?? undefined);
    const aparencia =
      linha.theme !== null &&
      linha.transparency !== null &&
      linha.reduce_motion !== null &&
      linha.appearance_version !== null
        ? {
            theme: linha.theme,
            transparency: linha.transparency,
            reduce_motion: linha.reduce_motion,
            version: linha.appearance_version,
          }
        : APARENCIA_INICIAL_DO_SERVICO;
    return {
      perfil: { name: linha.name, email: linha.email },
      confirmado: linha.confirmado,
      trocaPendente: linha.troca_pendente,
      fuso,
      aparencia,
    };
  },
  montar: ({ perfil, confirmado, trocaPendente, fuso, aparencia }): MinhaConta | null =>
    perfil
      ? {
          nome: perfil.name,
          email: perfil.email,
          emailConfirmado: confirmado,
          trocaEmailPendente: trocaPendente,
          fuso,
          aparencia,
        }
      : null,
};
