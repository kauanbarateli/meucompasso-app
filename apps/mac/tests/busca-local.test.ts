/** Sem internet, a busca olha só a cópia do Mac e respeita as áreas desativadas (MC23-01). */
import type { Visao } from "@app/sync/motor";
import { describe, expect, it } from "vitest";
import { criarProcuraNaCopia } from "../pacote/busca-local.ts";

const NOTA = "01990000-0000-7000-8000-000000000001";
const VERSAO = "01990000-0000-7000-8000-000000000002";

type Campos = Visao["registros"][number]["fields"];

const registro = (type: string, entity_id: string, fields: Campos) => ({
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
const motor: Parameters<typeof criarProcuraNaCopia>[0] = {
  visao: async () => visao,
  temLeituraConferida: async () => true,
};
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

  it("diz o que a cópia não alcança e marca a nota arquivada", async () => {
    const arquivada: Visao = {
      registros: [
        registro("nota", NOTA, {
          title: "Tipografia da capa",
          content: null,
          first_line: "",
          archived: true,
          changed_at: "2026-12-20T12:00:00.000Z",
        }),
      ],
      pendencias: [],
    };
    const com = (guardadas: string[]) =>
      criarProcuraNaCopia(
        { visao: async () => arquivada, temLeituraConferida: async () => true },
        () => true,
        async () => guardadas,
      )("tipografia", null, nenhuma);

    const resposta = await com([]);
    expect(resposta.fora).toEqual([
      "Projetos",
      "Biblioteca",
      "Estudos",
      "Arquivos",
      "Reuniões",
      "Google Drive",
      "Finanças",
    ]);
    expect(resposta.grupos[0]?.itens[0]?.origem).toBe("Notas rápidas · Arquivada");
    // Área desativada não é falta da cópia.
    expect((await com(["projetos"])).fora).toEqual([
      "Biblioteca",
      "Estudos",
      "Arquivos",
      "Reuniões",
      "Google Drive",
      "Finanças",
    ]);
  });

  it("sem leitura conferida, diz que não há cópia em vez de dizer que nada foi achado", async () => {
    const procurar = criarProcuraNaCopia(
      {
        visao: async () => ({ registros: [], pendencias: [] }),
        temLeituraConferida: async () => false,
      },
      () => true,
      async () => [],
    );

    await expect(procurar("tipografia", null, nenhuma)).rejects.toThrow("Não há cópia neste Mac.");
  });
});
