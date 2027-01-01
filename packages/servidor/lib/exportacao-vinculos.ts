import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Id } from "@app/base/identificadores";
import { sql } from "kysely";
import type { Transacao } from "../modulo.ts";

const TAMANHO_DA_PAGINA = 1000;

export function abrirVinculosDoPlano(pasta: string) {
  const indice = new DatabaseSync(join(pasta, "vinculos.sqlite"));
  return {
    async carregar(banco: Transacao, titular: Id, exportacao: string) {
      indice.exec(`
        PRAGMA cache_size = -256;
        CREATE TABLE vinculos (id TEXT PRIMARY KEY) WITHOUT ROWID;
        BEGIN;
      `);
      const guardar = indice.prepare("INSERT INTO vinculos VALUES (?) ON CONFLICT (id) DO NOTHING");
      let depois = 0;
      // A chave de posição percorre o plano uma vez, com a política da conta em vigor.
      while (true) {
        const { rows } = await sql<{ position: number; object_id: string | null }>`
          SELECT position,
            CASE WHEN metadata->>'current' = 'true' THEN metadata->>'id' END AS object_id
          FROM account_export_file_plan
          WHERE owner_id = ${titular} AND export_id = ${exportacao} AND position > ${depois}
          ORDER BY position LIMIT ${TAMANHO_DA_PAGINA}
        `.execute(banco);
        for (const { position, object_id } of rows) {
          if (object_id !== null) guardar.run(object_id);
          depois = position;
        }
        if (rows.length < TAMANHO_DA_PAGINA) break;
      }
      indice.exec("COMMIT");
    },
    buscar(objetos: readonly string[]) {
      const consulta = indice.prepare(
        "SELECT vinculos.id FROM json_each(?) AS objeto JOIN vinculos ON vinculos.id = objeto.value",
      );
      const presentes = new Set<string>();
      for (const { id } of consulta.all(JSON.stringify(objetos))) {
        if (typeof id === "string") presentes.add(id);
      }
      return presentes;
    },
    fechar() {
      indice.close();
    },
  };
}
