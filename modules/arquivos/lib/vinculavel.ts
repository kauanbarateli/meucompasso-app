/** O arquivo do Drive como registro que se liga a outro (ADR 0099). Pasta não entra. */
import type { Id } from "@app/base/identificadores";
import type { RegistroVinculado, TipoVinculavel } from "@app/servidor/modulo";
import { sql } from "kysely";
import { TIPO_VINCULAVEL } from "../contrato.ts";

interface Linha {
  id: Id;
  name: string;
  parent_id: string | null;
  na_lixeira: boolean;
}

const destino = (pasta: string | null) => (pasta ? `/drive?pasta=${pasta}` : "/drive");

export const arquivoVinculavel: TipoVinculavel = {
  ...TIPO_VINCULAVEL,
  async listar({ banco, titular }, limite) {
    const { rows } = await sql<Linha>`
      SELECT id, name FROM drive_entries
      WHERE owner_id = ${titular} AND object_id IS NOT NULL AND trash_id IS NULL
      ORDER BY modified_at DESC, id LIMIT ${limite}
    `.execute(banco);
    return rows.map(({ id, name }) => ({ id, titulo: name, situacao: null }));
  },
  async ler({ banco, titular }, ids) {
    if (!ids.length) return new Map();
    const { rows } = await sql<Linha>`
      SELECT id, name, parent_id, trash_id IS NOT NULL AS na_lixeira FROM drive_entries
      WHERE owner_id = ${titular} AND object_id IS NOT NULL AND id = ANY(${[...ids]}::uuid[])
    `.execute(banco);
    return new Map(
      rows.map((linha): [Id, RegistroVinculado] => [
        linha.id,
        linha.na_lixeira
          ? { indisponivel: "excluido" }
          : { titulo: linha.name, situacao: null, destino: destino(linha.parent_id) },
      ]),
    );
  },
};
