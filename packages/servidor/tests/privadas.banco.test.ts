/** A rota genérica é exercitada pelo serviço com duas contas sintéticas. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { z } from "zod";
import { type Ambiente, ORIGEM, type Pessoa } from "../../testes/ambiente.ts";
import { criarApi } from "../api.ts";
import { definirServidor } from "../modulo.ts";
import { abrirAnotacoes, anotacoes } from "./apoio.ts";

let ambiente: Ambiente;
let pessoa: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
  pessoa = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

const modulo = definirServidor({
  ...anotacoes,
  privadas: {
    lerSintetico: {
      soNoAplicativo: true,
      entrada: z.strictObject({ marcador: z.string() }),
      executar: async (_contexto, entrada: { marcador: string }) => ({
        recebido: entrada.marcador,
      }),
    },
    falharSintetico: {
      soNoAplicativo: true,
      entrada: z.strictObject({}),
      executar: async () => {
        throw new Error("marcador-de-erro-do-banco");
      },
    },
  },
});

const requisicao = (nome: string, body: unknown, metodo = "POST") =>
  new Request(`${ORIGEM}/api/v1/privadas/${nome}`, {
    method: metodo,
    headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
    ...(metodo === "POST" && { body: JSON.stringify(body) }),
  });

it("recebe só POST, devolve dados sem recibo e não registra o corpo nem o erro", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const inicio = ambiente.diagnosticos.length;
  const resposta = await api.tratar(requisicao("lerSintetico", { marcador: "entrada-sintetica" }));
  expect(resposta.status).toBe(200);
  expect(resposta.headers.get("cache-control")).toBe("no-store");
  expect(await resposta.json()).toMatchObject({ data: { recebido: "entrada-sintetica" } });
  expect((await api.tratar(requisicao("lerSintetico", {}, "GET"))).status).toBe(404);
  const erro = await api.tratar(requisicao("falharSintetico", {}));
  expect(erro.status).toBe(503);
  const visivel = JSON.stringify([await erro.json(), ambiente.diagnosticos.slice(inicio)]);
  expect(visivel).not.toContain("entrada-sintetica");
  expect(visivel).not.toContain("marcador-de-erro-do-banco");
});

it("a operação reservada é indistinguível de ausente para cliente de fora", async () => {
  const api = criarApi({
    ...ambiente.fontes,
    modulos: [modulo],
    sessoes: {
      sessaoDe: async () => ({
        titular: pessoa.titular,
        cliente: "sintetico",
        canal: "agente",
        doAplicativo: false,
        capacidades: new Set(["lerSintetico"]),
      }),
    },
  });
  const primeira = await api.tratar(requisicao("lerSintetico", { marcador: "sintetico" }));
  const ausente = await api.tratar(requisicao("naoExiste", { marcador: "sintetico" }));
  expect(primeira.status).toBe(404);
  expect(ausente.status).toBe(primeira.status);
  expect((await primeira.json()).error).toEqual((await ausente.json()).error);
});
