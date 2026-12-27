/** Só a descrição do lançamento: nenhum valor ou saldo entra na busca. */
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type { FonteDeBusca } from "@app/servidor/modulo";
import { sql } from "kysely";

const palavras = (texto: string) =>
  texto
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];
export const lancamentosNaBusca: FonteDeBusca = {
  tipo: "lancamento",
  grupo: "Lançamentos",
  ordem: 9,
  soNoAplicativo: true,
  capacidadeDoAplicativo: "financas.ler",
  destino: { tela: "/financas", parametro: "lancamento" },
  async candidatos({ banco, titular }, termos, limite) {
    const { rows } = await sql<{
      id: Id;
      description: string;
    }>`SELECT id, description FROM ledger_entries
      WHERE owner_id=${titular} AND deleted_at IS NULL AND NOT EXISTS (
        SELECT 1 FROM money_preferences WHERE owner_id=${titular} AND hidden)
      ORDER BY changed_at DESC, id`.execute(banco);
    return rows
      .filter(({ description }) => {
        const p = palavras(description);
        return termos.every((t) => p.some((v) => v.startsWith(t)));
      })
      .slice(0, limite)
      .map(({ id }) => id);
  },
  async ler({ banco, titular }, ids) {
    if (!ids.length) return [];
    const { rows } = await sql<{ id: Id; description: string; periodo: string; changed_at: Date }>`
      SELECT id, description, to_char(occurred_on, 'YYYY-MM') AS periodo, changed_at FROM ledger_entries
      WHERE owner_id=${titular} AND id=ANY(${[...ids]}::uuid[]) AND deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM money_preferences WHERE owner_id=${titular} AND hidden)`.execute(
      banco,
    );
    return rows.map((linha) => ({
      id: linha.id,
      titulo: linha.description,
      texto: "",
      origem: null,
      periodo: linha.periodo,
      mudadoEm: instante(new Date(linha.changed_at).toISOString()),
    }));
  },
  async listar() {
    return [];
  },
};
