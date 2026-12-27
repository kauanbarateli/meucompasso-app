/** Livro, série e filme como registros que se ligam a outro (ADR 0099). */
import type { Id } from "@app/base/identificadores";
import type { TipoVinculavel } from "@app/servidor/modulo";
import { TIPO_VINCULAVEL } from "../contrato.ts";
import { obras, obrasPresentes } from "./tabelas.ts";

export const livroVinculavel: TipoVinculavel = {
  ...TIPO_VINCULAVEL,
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

function videoVinculavel(kind: "series" | "film", dados: Omit<TipoVinculavel, "listar" | "ler">) {
  const vivos = (contexto: Parameters<TipoVinculavel["listar"]>[0]) =>
    obrasPresentes(contexto).where("kind", "=", kind).select(["id", "title", "release_year"]);
  // O ano, quando a pessoa o informou, distingue duas obras de mesmo título.
  const ano = (valor: number | null) => (valor === null ? null : String(valor));
  return {
    ...dados,
    async listar(contexto, limite) {
      const linhas = await vivos(contexto)
        .orderBy("changed_at", "desc")
        .orderBy("id")
        .limit(limite)
        .execute();
      return linhas.map((linha) => ({
        id: linha.id as Id,
        titulo: linha.title,
        situacao: ano(linha.release_year),
      }));
    },
    async ler(contexto, ids) {
      if (!ids.length) return new Map();
      const linhas = await vivos(contexto).where("id", "in", ids).execute();
      return new Map(
        linhas.map((linha) => [
          linha.id as Id,
          { titulo: linha.title, situacao: ano(linha.release_year), destino: "/biblioteca" },
        ]),
      );
    },
  } satisfies TipoVinculavel;
}

export const serieVinculavel = videoVinculavel("series", {
  tipo: "serie",
  titulo: "Séries",
  icone: "serie",
});
export const filmeVinculavel = videoVinculavel("film", {
  tipo: "filme",
  titulo: "Filmes",
  icone: "filme",
});
