/**
 * O módulo de uma tabela inventada no próprio teste: só o que a exclusão da conta pede dele. A
 * tabela leva `owner_id`.
 */
import { definirServidor } from "@app/servidor/modulo";
import { sql } from "kysely";

export const moduloQueApaga = (tabela: string) =>
  definirServidor({
    id: "sonda-tabela-nova",
    inventario: [],
    comandos: {},
    consultas: {},
    dadosDaConta: {
      exportar: async () => ({}),
      async excluirDoTitular({ banco, titular }) {
        await sql`DELETE FROM ${sql.table(tabela)} WHERE owner_id = ${titular}`.execute(banco);
      },
    },
  });
