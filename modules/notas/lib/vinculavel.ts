/** A nota como registro que se liga a outro (ADR 0099). O documento não sai daqui. */
import type { Id } from "@app/base/identificadores";
import type { RegistroVinculado, TipoVinculavel } from "@app/servidor/modulo";
import { TIPO_VINCULAVEL, vinculoDaNota } from "../contrato.ts";
import { cadernosDoTitular, notasDoTitular } from "./tabelas.ts";

export const notaVinculavel: TipoVinculavel = {
  ...TIPO_VINCULAVEL,
  async listar(contexto, limite) {
    const linhas = await notasDoTitular(contexto)
      .select(["id", "title", "first_line", "archived"])
      .where("deleted_at", "is", null)
      .orderBy("changed_at", "desc")
      .orderBy("id")
      .limit(limite)
      .execute();
    return linhas.map((linha) => {
      const { titulo, situacao } = vinculoDaNota(linha);
      return { id: linha.id as Id, titulo, situacao };
    });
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
        linha.deleted_at ? { indisponivel: "excluido" } : vinculoDaNota(linha),
      ]),
    );
  },
};

/** O caderno se abre sem copiar suas notas para o projeto. */
export const cadernoVinculavel: TipoVinculavel = {
  tipo: "caderno",
  titulo: "Cadernos",
  icone: "arquivo",
  async listar(contexto, limite) {
    const linhas = await cadernosDoTitular(contexto)
      .select(["id", "name"])
      .where("deleted_at", "is", null)
      .orderBy("changed_at", "desc")
      .orderBy("id")
      .limit(limite)
      .execute();
    return linhas.map((linha) => ({ id: linha.id as Id, titulo: linha.name, situacao: null }));
  },
  async ler(contexto, ids) {
    if (!ids.length) return new Map();
    const linhas = await cadernosDoTitular(contexto)
      .select(["id", "name", "deleted_at"])
      .where("id", "in", ids)
      .execute();
    return new Map(
      linhas.map((linha): [Id, RegistroVinculado] => [
        linha.id as Id,
        linha.deleted_at
          ? { indisponivel: "excluido" }
          : { titulo: linha.name, situacao: null, destino: `/notas?caderno=${linha.id}` },
      ]),
    );
  },
};
