import type { Visao } from "@app/sync/motor";
import { expect, it } from "vitest";
import { escolhasDaFila } from "../pacote/escolhas-da-fila.ts";

it.each(["corrigir", "atencao", "defeito"] as const)(
  "oferece a pergunta da exclusão após parada %s, inclusive criação",
  (estado) => {
    for (const command of ["editarTarefa", "criarTarefa"]) {
      const comum = {
        entityId: "tarefa-sintetica",
        criadaEm: "2026-12-27T12:00:00.000Z",
        changes: {},
        recibo: null,
        recusa: null,
        atual: { version: 2, epoca: "1", fields: { title: "Texto do outro aparelho" } },
      };
      const visao: Visao = {
        registros: [],
        pendencias: [
          { ...comum, operationId: "primeira", command, estado },
          { ...comum, operationId: "exclusao", command: "excluirTarefa", estado: "pendente" },
        ],
      };
      expect(escolhasDaFila(visao).conflitos).toEqual([
        expect.objectContaining({
          acaoDaFila: "exclusao",
          exclusaoOperacao: "exclusao",
          campos: expect.arrayContaining([
            expect.objectContaining({ campo: "title", outro: "Texto do outro aparelho" }),
          ]),
        }),
      ]);
    }
  },
);

it("pergunta pela exclusão de projeto depois de edição recusada ou sem recibo", async () => {
  const { escolhasDosProjetos } = await import("../pacote/escolhas-da-fila.ts");
  for (const estado of ["corrigir", "atencao"] as const) {
    const comum = {
      entityId: "projeto-sintetico",
      criadaEm: "2026-12-27T12:00:00.000Z",
      changes: {},
      recibo: null,
      recusa: null,
      atual: { version: 2, epoca: "1", fields: { name: "Nome do outro aparelho" } },
    };
    const visao: Visao = {
      registros: [],
      pendencias: [
        { ...comum, operationId: "edicao", command: "editarProjeto", estado },
        { ...comum, operationId: "exclusao", command: "excluirProjeto", estado: "pendente" },
      ],
    };
    expect(escolhasDosProjetos(visao)).toMatchObject([
      {
        acaoDaFila: "exclusao",
        exclusaoOperacao: "exclusao",
        campos: [{ campo: "name", outro: "Nome do outro aparelho" }],
      },
    ]);
  }
});

it("uma recusa que só pode ser descartada não manda tentar de novo", () => {
  const visao: Visao = {
    registros: [],
    pendencias: [
      {
        operationId: "edicao",
        entityId: "tarefa-sintetica",
        command: "editarTarefa",
        estado: "corrigir",
        criadaEm: "2026-12-27T12:00:00.000Z",
        changes: {},
        recusa: null,
        atual: { version: 2, epoca: "1", fields: { title: "Original" } },
        recibo: {
          contract: "sync/v1",
          operation_id: "edicao",
          entity_id: "tarefa-sintetica",
          result: "rejected",
          code: "invalido",
          message: "Valor inválido. Tente de novo.",
          version: null,
          change_number: null,
          recorded_at: "2026-12-27T12:00:00.000Z",
          conflicts: [],
          last_change: null,
        },
      },
    ],
  };
  expect(escolhasDaFila(visao).conflitos).toMatchObject([
    { acaoDaFila: "recusa", aviso: "Valor inválido." },
  ]);
  expect(JSON.stringify(escolhasDaFila(visao))).not.toContain("Tente de novo");
});

it.each([
  ["Confira os campos e tente de novo.", "Confira os campos."],
  ["Valor inválido. Tente de novo.", "Valor inválido."],
])("a recusa retira a orientação de reenvio inteira: %s", async (mensagem, aviso) => {
  const { escolhasDosProjetos } = await import("../pacote/escolhas-da-fila.ts");
  for (const command of ["editarTarefa", "editarProjeto"]) {
    const visao: Visao = {
      registros: [],
      pendencias: [
        {
          operationId: "edicao",
          entityId: "id-sintetico",
          command,
          estado: "corrigir",
          criadaEm: "2026-12-27T12:00:00.000Z",
          changes: {},
          recusa: null,
          atual: { version: 2, epoca: "1", fields: { title: "Tarefa", name: "Projeto" } },
          recibo: {
            contract: "sync/v1",
            operation_id: "edicao",
            entity_id: "id-sintetico",
            result: "rejected",
            code: "invalido",
            message: mensagem,
            version: null,
            change_number: null,
            recorded_at: "2026-12-27T12:00:00.000Z",
            conflicts: [],
            last_change: null,
          },
        },
      ],
    };
    const cartoes =
      command === "editarProjeto" ? escolhasDosProjetos(visao) : escolhasDaFila(visao).conflitos;
    expect(cartoes).toMatchObject([{ acaoDaFila: "recusa", aviso }]);
  }
});

it("exclusão de projeto que só espera o envio não diz que o projeto mudou", async () => {
  const { escolhasDosProjetos } = await import("../pacote/escolhas-da-fila.ts");
  const comum = {
    entityId: "projeto-sintetico",
    criadaEm: "2026-12-27T12:00:00.000Z",
    changes: {},
    recibo: null,
    recusa: null,
    atual: { version: 2, epoca: "1", fields: { name: "Nome que ninguém mudou" } },
    partida: { version: 2, epoca: "1" },
  };
  const excluir = { ...comum, operationId: "exclusao", command: "excluirProjeto" };
  for (const pendencias of [
    [{ ...excluir, estado: "conferir" as const }],
    [
      { ...comum, operationId: "edicao", command: "editarProjeto", estado: "conferir" as const },
      { ...excluir, estado: "pendente" as const },
    ],
  ])
    expect(escolhasDosProjetos({ registros: [], pendencias })).toEqual([]);

  // Guardada antes de a cópia ser refeita, ela não sai sozinha: a escolha continua.
  const refeita = { ...excluir, estado: "conferir" as const, partida: { version: 2, epoca: "0" } };
  expect(escolhasDosProjetos({ registros: [], pendencias: [refeita] })).toMatchObject([
    { acaoDaFila: "exclusao", exclusaoOperacao: "exclusao" },
  ]);
});
