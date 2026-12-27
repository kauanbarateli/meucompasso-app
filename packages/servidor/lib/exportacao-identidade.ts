import { sql } from "kysely";
import type { FonteDaExportacao } from "../exportacao-dados.ts";

const perfil: FonteDaExportacao = {
  modulo: "identidade",
  modo: "paginado",
  parte: {
    tipo: "perfil",
    leitura: {
      titulo: "Perfil",
      arquivo: "perfil",
      campos: {
        name: { rotulo: "Nome" },
        email: { rotulo: "E-mail" },
      },
    },
    async contar({ banco }) {
      const { rows } = await sql<{ total: string }>`
        SELECT count(*) AS total FROM current_owner_profile()`.execute(banco);
      return Number(rows[0]?.total);
    },
    async ler({ banco }) {
      const { rows } = await sql<{ name: string; email: string }>`
        SELECT name, email FROM current_owner_profile()`.execute(banco);
      return { linhas: rows, depois: null };
    },
  },
};

const aplicativos = (rotulos: Readonly<Record<string, string>>): FonteDaExportacao => ({
  modulo: "identidade",
  modo: "paginado",
  parte: {
    tipo: "aplicativos-autorizados",
    leitura: {
      titulo: "Aplicativos autorizados",
      arquivo: "aplicativos-autorizados",
      campos: {
        name: { rotulo: "Aplicativo" },
        authorized_at: { rotulo: "Autorizado em", formato: "instante" },
        capabilities: {
          rotulo: "O que pode fazer",
          valores: rotulos,
          codigos: Object.keys(rotulos),
        },
      },
    },
    async contar({ banco }) {
      const { rows } = await sql<{ total: string }>`
        SELECT count(*) AS total FROM current_owner_export_apps()`.execute(banco);
      return Number(rows[0]?.total);
    },
    async ler({ banco }, depois, limite) {
      const { rows } = await sql<{
        ordinal: string;
        name: string;
        capabilities: string[];
        authorized_at: Date;
      }>`
        SELECT ordinal, name, capabilities, authorized_at FROM current_owner_export_apps()
        WHERE ordinal > ${depois ?? "0"} ORDER BY ordinal LIMIT ${limite + 1}`.execute(banco);
      const haMais = rows.length > limite;
      if (haMais) rows.pop();
      return {
        linhas: rows.map(({ name, capabilities, authorized_at }) => ({
          name,
          capabilities,
          authorized_at,
        })),
        depois: haMais ? (rows.at(-1)?.ordinal ?? null) : null,
      };
    },
  },
});

export const fontesDaIdentidade = (rotulos: Readonly<Record<string, string>>) => [
  perfil,
  aplicativos(rotulos),
];
