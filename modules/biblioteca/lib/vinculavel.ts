/** O livro como registro que se liga a outro (ADR 0099). */
import type { Id } from "@app/base/identificadores";
import type { TipoVinculavel } from "@app/servidor/modulo";
import { obras } from "./tabelas.ts";

export const livroVinculavel: TipoVinculavel = {
  tipo: "livro",
  titulo: "Livros",
  icone: "biblioteca",
  async listar(contexto, limite) {
    const linhas = await obras(contexto)
      .select(["id", "title", "author"])
      .orderBy("changed_at", "desc")
      .orderBy("id")
      .limit(limite)
      .execute();
    return linhas.map((linha) => ({
      id: linha.id as Id,
      titulo: linha.title,
      situacao: linha.author,
    }));
  },
  async ler(contexto, ids) {
    if (!ids.length) return new Map();
    const linhas = await obras(contexto)
      .select(["id", "title", "author"])
      .where("id", "in", ids)
      .execute();
    return new Map(
      linhas.map((linha) => [
        linha.id as Id,
        { titulo: linha.title, situacao: linha.author, destino: `/biblioteca?livro=${linha.id}` },
      ]),
    );
  },
};
