import { afterAll, beforeAll, expect, it } from "vitest";
import { type Ambiente, ORIGEM, type Pessoa } from "../../testes/ambiente.ts";
import { criarApi } from "../api.ts";
import type { Sessao } from "../identidade.ts";
import { type Contexto, definirServidor } from "../modulo.ts";
import { abrirAnotacoes, anotacoes } from "./apoio.ts";

let ambiente: Ambiente;
let a: Pessoa;

beforeAll(async () => {
  ambiente = await abrirAnotacoes();
  a = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

const { entrada } = anotacoes.consultas.listaDeAnotacoes;
const ler = {
  capacidade: "agenda.ler",
  entrada,
  carregar(contexto: Contexto) {
    return Promise.resolve({
      agenda: contexto.temCapacidade?.("agenda.ler") ?? false,
      tarefas: contexto.temCapacidade?.("tarefas.ler") ?? false,
      arbitraria: contexto.temCapacidade?.("capacidade.sintetica") ?? false,
    });
  },
  montar: (dados: { agenda: boolean; tarefas: boolean; arbitraria: boolean }) => dados,
};
const modulo = definirServidor({
  ...anotacoes,
  consultas: { consultaPrincipal: ler, consultaAdicional: ler },
});

const consultar = (api: ReturnType<typeof criarApi>, adicionais: string[] = []) =>
  api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/consultaPrincipal`, { headers: a.cabecalhos }),
    {
      consultasAdicionais: adicionais,
    },
  );

it("o aplicativo pode ler campos de qualquer capacidade, inclusive na consulta adicional", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const resposta = await consultar(api, ["consultaAdicional"]);
  const todas = { agenda: true, tarefas: true, arbitraria: true };
  expect(resposta.status).toBe(200);
  expect(await resposta.json()).toMatchObject({
    data: todas,
    adicionais: { consultaAdicional: todas },
  });
});

it("a consulta e a adicional usam as capacidades atuais da mesma sessão, inclusive após revogar", async () => {
  let capacidades: Sessao["capacidades"] = new Set(["agenda.ler", "tarefas.ler"]);
  const api = criarApi({
    ...ambiente.fontes,
    modulos: [modulo],
    sessoes: {
      sessaoDe: async () => ({
        titular: a.titular,
        canal: "agente",
        doAplicativo: false,
        cliente: "cliente-sintetico",
        capacidades,
      }),
    },
  });
  const primeira = await consultar(api, ["consultaAdicional"]);
  expect(await primeira.json()).toMatchObject({
    data: { agenda: true, tarefas: true, arbitraria: false },
    adicionais: { consultaAdicional: { agenda: true, tarefas: true, arbitraria: false } },
  });
  capacidades = new Set(["agenda.ler"]);
  const segunda = await consultar(api, ["consultaAdicional"]);
  expect(segunda.status).toBe(200);
  expect(await segunda.json()).toMatchObject({
    data: { agenda: true, tarefas: false, arbitraria: false },
    adicionais: { consultaAdicional: { agenda: true, tarefas: false, arbitraria: false } },
  });
});
