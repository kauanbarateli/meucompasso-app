/** Sem internet, a busca olha só a cópia do Mac e respeita as áreas desativadas (MC23-01). */
import type { Motor, Visao } from "@app/sync/motor";
import { describe, expect, it } from "vitest";
import { criarProcuraNaCopia } from "../pacote/busca-local.ts";

const NOTA = "01990000-0000-7000-8000-000000000001";
const VERSAO = "01990000-0000-7000-8000-000000000002";

const registro = (type: string, entity_id: string, fields: Record<string, unknown>) => ({
  type,
  entity_id,
  version: 1,
  fields,
  situacao: "em_dia" as const,
  epoca: null,
  apos: null,
});

const visao: Visao = {
  registros: [
    registro("nota", NOTA, {
      title: "Tipografia da capa",
      content: null,
      first_line: "",
      changed_at: "2026-12-20T12:00:00.000Z",
    }),
    // O texto que o serviço recusou espera escolha: não é a nota.
    registro("versao_de_nota", VERSAO, { note_id: NOTA, title: "Tipografia antiga" }),
  ],
  pendencias: [],
};
const motor = {
  visao: async () => visao,
  temLeituraConferida: async () => true,
} as unknown as Motor;
const nenhuma = new Set<string>();
const titulos = (itens: { titulo: { texto: string }[] }[]) =>
  itens.map((item) => item.titulo.map(({ texto }) => texto).join(""));

describe("busca na cópia do Mac", () => {
  it("acha a nota uma vez só, pela versão atual", async () => {
    const procurar = criarProcuraNaCopia(
      motor,
      () => true,
      async () => [],
    );

    const { grupos } = await procurar("tipografia", null, nenhuma);
    expect(grupos).toHaveLength(1);
    expect(titulos(grupos[0]?.itens ?? [])).toEqual(["Tipografia da capa"]);
    expect((await procurar("antiga", null, nenhuma)).grupos).toEqual([]);
  });

  it("respeita a área desativada guardada na cópia, mesmo sem a tela saber", async () => {
    const procurar = criarProcuraNaCopia(
      motor,
      () => true,
      async () => ["notas"],
    );

    expect(await procurar("tipografia", null, nenhuma)).toMatchObject({
      grupos: [],
      desativados: [{ nome: "Notas", por: "voce" }],
    });
  });

  it("sem conseguir ler a lista, não mostra nada", async () => {
    const procurar = criarProcuraNaCopia(
      motor,
      () => true,
      async () => {
        throw new Error("sem lista");
      },
    );

    await expect(procurar("tipografia", null, nenhuma)).rejects.toThrow();
  });
});
