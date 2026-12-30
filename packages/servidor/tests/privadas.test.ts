import { identificador } from "@app/base/identificadores";
import { fuso, instante } from "@app/base/tempo";
import { expect, it } from "vitest";
import { z } from "zod";
import { criarApi, type FontesDaApi } from "../api.ts";

it("uma operação privada aceita POST e devolve dados sem recibo nem cache", async () => {
  const titular = identificador("0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a14");
  const fontes = {
    banco: {
      lerComoPessoa: async (_titular: unknown, executar: (banco: object) => unknown) =>
        executar({}),
    },
    sessoes: {
      sessaoDe: async () => ({
        titular,
        canal: "web",
        cliente: "sintetico",
        capacidades: "todas",
        doAplicativo: true,
        sessao: "opaca",
        cabecalhos: new Headers({ "set-cookie": "sessao=atrasada" }),
      }),
    },
    conta: { ler: async () => ({ fuso: fuso("UTC") }) },
    modulos: [
      {
        id: "sintetico",
        comandos: {},
        consultas: {},
        privadas: {
          lerSegredo: {
            soNoAplicativo: true,
            entrada: z.strictObject({ valor: z.string() }),
            executar: async (_contexto: unknown, entrada: { valor: string }) => ({
              valor: entrada.valor,
            }),
          },
        },
        inventario: [],
        dadosDaConta: { exportar: async () => ({}), excluir: async () => {} },
      },
    ],
    relogio: { agora: () => instante("2026-12-26T12:00:00Z") },
    ids: { novo: () => titular },
    origem: "http://localhost:3000",
    chave: "sintetica",
    registrar: () => {},
  } as unknown as FontesDaApi;
  const resposta = await criarApi(fontes).tratar(
    new Request("http://localhost:3000/api/v1/privadas/lerSegredo", {
      method: "POST",
      headers: { origin: "http://localhost:3000", "content-type": "application/json" },
      body: JSON.stringify({ valor: "sintetico" }),
    }),
  );
  expect(resposta.status).toBe(200);
  expect(resposta.headers.get("cache-control")).toBe("no-store");
  expect(resposta.headers.getSetCookie()).toEqual([]);
  expect(await resposta.json()).toMatchObject({ data: { valor: "sintetico" } });
});
