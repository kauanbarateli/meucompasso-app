/** A nota como registro que se liga a outro (ADR 0099). O documento não sai daqui. */
import type { Id } from "@app/base/identificadores";
import type { RegistroVinculado, TipoVinculavel } from "@app/servidor/modulo";
import { notasDoTitular } from "./tabelas.ts";

const titulo = (linha: { title: string; first_line: string }) =>
  linha.title.trim() || linha.first_line || "Nota sem título";
const situacao = (arquivada: boolean) => (arquivada ? "Arquivada" : null);

export const notaVinculavel: TipoVinculavel = {
  tipo: "nota",
  titulo: "Notas",
  icone: "nota",
  async listar(contexto, limite) {
    const linhas = await notasDoTitular(contexto)
      .select(["id", "title", "first_line", "archived"])
      .where("deleted_at", "is", null)
      .orderBy("changed_at", "desc")
      .orderBy("id")
      .limit(limite)
      .execute();
    return linhas.map((linha) => ({
      id: linha.id as Id,
      titulo: titulo(linha),
      situacao: situacao(linha.archived),
    }));
  },
  async ler(contexto, ids) {
    if (!ids.length) return new Map();
    const linhas = await notasDoTitular(contexto)
      .select(["id", "title", "first_line", "archived", "deleted_at"])
      .where("id", "in", ids)
      .execute();
    return new Map(
      linhas.map((linha): [Id, RegistroVinculado] => [
        linha.id as Id,
        linha.deleted_at
          ? { indisponivel: "excluido" }
          : {
              titulo: titulo(linha),
              situacao: situacao(linha.archived),
              destino: `/notas?nota=${linha.id}`,
            },
      ]),
    );
  },
};
