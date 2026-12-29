import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { type Ambiente, ORIGEM, type Pessoa } from "../../testes/ambiente.ts";
import { criarApi, Recusa } from "../api.ts";
import type { Sessao } from "../identidade.ts";
import type { Interruptores } from "../interruptores.ts";
import { type Consulta, definirServidor } from "../modulo.ts";
import { abrirAnotacoes, anotacoes, novaAnotacao, rascunhos } from "./apoio.ts";

let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
let anotacaoDeA: string;

const semParametros = z.strictObject({});
const momento: Consulta<object, string> = {
  capacidade: "anotacoes.ler",
  entrada: semParametros,
  carregar: async ({ banco }) =>
    (await sql<{ agora: string }>`SELECT transaction_timestamp()::text AS agora`.execute(banco))
      .rows[0]?.agora ?? "",
  montar: (agora) => ({ agora }),
};
const umaAnotacao: Consulta<{ id: string }, { label: string } | null> = {
  capacidade: "anotacoes.ler",
  entrada: z.strictObject({ id: z.uuid() }),
  carregar: async ({ banco, titular }, { id }) =>
    (await banco
      .selectFrom("test_notes")
      .select("label")
      .where("owner_id", "=", titular)
      .where("id", "=", id)
      .executeTakeFirst()) ?? null,
  montar: (linha) => linha,
};
const quebrada: Consulta<object, unknown> = {
  capacidade: "anotacoes.ler",
  entrada: semParametros,
  carregar: ({ banco }) => sql`SELECT * FROM tabela_que_nao_existe`.execute(banco),
  montar: (linhas) => linhas,
};
const semAcesso = {
  entrada: semParametros,
  carregar: async () => "segredo",
  montar: (valor: string) => ({ valor }),
};
const fixa: Consulta<object, string> = { ...semAcesso, capacidade: "anotacoes.ler" };

const principal = definirServidor({
  ...anotacoes,
  consultas: {
    ...anotacoes.consultas,
    momento,
    outroMomento: momento,
    umaAnotacao,
    quebrada,
    soDoApp: { ...semAcesso, soNoAplicativo: true },
    comTexto: { ...fixa, entradaNoCorpo: true },
    deFora: { ...fixa, deFora: async () => ({}) },
  },
});
const reservado = definirServidor({ ...rascunhos, foraDoLote: true, consultas: { doCofre: fixa } });

beforeAll(async () => {
  ambiente = await abrirAnotacoes();
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
  anotacaoDeA = ambiente.novoId();
  await a.comando("criarAnotacao", { entity_id: anotacaoDeA, ...novaAnotacao("de A") });
  await b.comando("criarAnotacao", novaAnotacao("de B"));
});
afterAll(() => ambiente?.fechar());

const api = (fontes: Partial<Parameters<typeof criarApi>[0]> = {}) =>
  criarApi({ ...ambiente.fontes, modulos: [principal, reservado], ...fontes });

function pedir(pessoa: Pessoa, corpo: unknown, servico = api()) {
  return servico.tratar(
    new Request(`${ORIGEM}/api/v1/lote-de-consultas`, {
      method: "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(corpo),
    }),
  );
}

type Item = { data?: unknown; error?: { code: string } };
async function itens(pessoa: Pessoa, consultas: unknown[], servico = api()): Promise<Item[]> {
  const resposta = await pedir(pessoa, { consultas }, servico);
  expect(resposta.status).toBe(200);
  return ((await resposta.json()) as { data: Item[] }).data;
}
const codigos = (lidos: Item[]) => lidos.map((item) => item.error?.code ?? "ok");
const deFora = (capacidades: string[]) =>
  api({
    sessoes: {
      sessaoDe: async (): Promise<Sessao> => ({
        titular: a.titular,
        canal: "agente",
        doAplicativo: false,
        cliente: "cliente-sintetico",
        capacidades: new Set(capacidades),
      }),
    },
  });

describe("consultas em lote", () => {
  it("responde cada uma no formato de quando vai sozinha, na mesma leitura", async () => {
    const lidos = await itens(a, [
      { nome: "listaDeAnotacoes" },
      { nome: "umaAnotacao", params: { id: anotacaoDeA } },
      { nome: "momento" },
      { nome: "outroMomento" },
    ]);
    expect(lidos.slice(0, 2)).toEqual([
      { data: { anotacoes: ["de A"] } },
      { data: { label: "de A" } },
    ]);
    expect(lidos[2]?.data).toEqual(lidos[3]?.data);
  });

  it("B não lê o que é de A, nem pedindo pelo identificador", async () => {
    const lidos = await itens(b, [
      { nome: "listaDeAnotacoes" },
      { nome: "umaAnotacao", params: { id: anotacaoDeA } },
    ]);
    expect(lidos[0]?.data).toEqual({ anotacoes: ["de B"] });
    expect(codigos(lidos)).toEqual(["ok", "nao_encontrado"]);
    expect(JSON.stringify(lidos)).not.toContain("de A");
  });

  it("a recusa e a falha de uma não derrubam as outras", async () => {
    const lidos = await itens(a, [
      { nome: "quebrada" },
      { nome: "naoExiste" },
      { nome: "umaAnotacao", params: { id: "errado" } },
      { nome: "listaDeAnotacoes" },
    ]);
    expect(codigos(lidos)).toEqual(["indisponivel", "nao_encontrado", "invalido", "ok"]);
    expect(JSON.stringify(lidos)).not.toContain("tabela_que_nao_existe");
  });

  it("não leva texto digitado, leitura de fora nem o que o módulo reserva", async () => {
    const lidos = await itens(a, [{ nome: "comTexto" }, { nome: "deFora" }, { nome: "doCofre" }]);
    expect(codigos(lidos)).toEqual(["invalido", "invalido", "invalido"]);
    expect(JSON.stringify(lidos)).not.toContain("segredo");
  });

  it("um aplicativo de fora só recebe o que a permissão dele dá", async () => {
    const consultas = [{ nome: "listaDeAnotacoes" }, { nome: "soDoApp" }, { nome: "momento" }];
    const sem = await itens(a, consultas, deFora([]));
    expect(codigos(sem)).toEqual(["sem_permissao", "nao_encontrado", "sem_permissao"]);
    const com = await itens(a, consultas, deFora(["anotacoes.ler"]));
    expect(codigos(com)).toEqual(["ok", "nao_encontrado", "ok"]);
  });

  it("o módulo desligado recusa só as consultas dele", async () => {
    const interruptores = {
      desligado: async (_: string, alvo: string) => alvo === "rascunhos",
      exigirModulo: async () => {
        throw new Recusa("modulo_desligado");
      },
    } as unknown as Interruptores;
    const outro = definirServidor({ ...rascunhos, consultas: { dosRascunhos: fixa } });
    const lidos = await itens(
      a,
      [{ nome: "dosRascunhos" }, { nome: "listaDeAnotacoes" }],
      api({ modulos: [principal, outro], interruptores }),
    );
    expect(codigos(lidos)).toEqual(["modulo_desligado", "ok"]);
  });

  it("recusa o lote vazio, com mais de vinte nomes ou com campo a mais", async () => {
    const um = { nome: "momento" };
    for (const corpo of [
      { consultas: [] },
      { consultas: Array.from({ length: 21 }, () => um) },
      { consultas: [{ ...um, conta: b.titular }] },
      { consultas: [um], conta: b.titular },
    ])
      expect((await pedir(a, corpo)).status).toBe(400);
    expect((await pedir(a, { consultas: Array.from({ length: 20 }, () => um) })).status).toBe(200);
  });
});
