/** Os limites do lote (ADR 0134): conexões, aceite, suspensão e um item que não alcança outro. */
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { type Ambiente, ORIGEM, type Pessoa } from "../../testes/ambiente.ts";
import { criarApi } from "../api.ts";
import { criarBanco } from "../banco.ts";
import { criarInterruptores } from "../interruptores.ts";
import { type Consulta, definirServidor } from "../modulo.ts";
import { abrirAnotacoes, anotacoes, novaAnotacao } from "./apoio.ts";

let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;

const semParametros = z.strictObject({});

/** Cai no meio, já com o papel e o titular trocados na transação. */
const trocaECai: Consulta<object, unknown> = {
  capacidade: "anotacoes.ler",
  entrada: semParametros,
  carregar: async ({ banco }) => {
    await sql`SELECT set_config('app.owner_id', ${b.titular}, true)`.execute(banco);
    await sql`SET LOCAL ROLE app_secrets`.execute(banco);
    throw new Error("falha sintética");
  },
  montar: (linhas) => linhas,
};
const quemSou: Consulta<object, unknown> = {
  capacidade: "anotacoes.ler",
  entrada: semParametros,
  carregar: async ({ banco }) =>
    (
      await sql`SELECT current_user::text AS papel, current_setting('app.owner_id') AS titular`.execute(
        banco,
      )
    ).rows[0],
  montar: (linha) => linha,
};
const quebradaComParametro: Consulta<{ id: string }, unknown> = {
  capacidade: "anotacoes.ler",
  entrada: z.strictObject({ id: z.string() }),
  carregar: ({ banco }, { id }) =>
    sql`SELECT ${id}::text FROM tabela_que_nao_existe`.execute(banco),
  montar: (linhas) => linhas,
};

const comEstimativa: Consulta<{ estimate?: "1" | undefined }, unknown> = {
  capacidade: "anotacoes.ler",
  entrada: z.strictObject({ estimate: z.literal("1").optional() }),
  sozinhaQuando: ({ estimate }) => estimate === "1",
  carregar: async () => "lido",
  montar: (valor) => ({ valor }),
};

const modulo = definirServidor({
  ...anotacoes,
  consultas: { ...anotacoes.consultas, trocaECai, quemSou, quebradaComParametro, comEstimativa },
});

beforeAll(async () => {
  ambiente = await abrirAnotacoes();
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
  await a.comando("criarAnotacao", novaAnotacao("de A"));
  await b.comando("criarAnotacao", novaAnotacao("de B"));
});
afterAll(() => ambiente?.fechar());

const api = (fontes: Partial<Parameters<typeof criarApi>[0]> = {}) =>
  criarApi({ ...ambiente.fontes, modulos: [modulo], ...fontes });

const pedir = (pessoa: Pessoa, corpo: unknown, servico = api()) =>
  servico.tratar(
    new Request(`${ORIGEM}/api/v1/lote-de-consultas`, {
      method: "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(corpo),
    }),
  );

type Item = { data?: unknown; error?: { code: string } };
const codigos = (itens: Item[]) => itens.map((item) => item.error?.code ?? "ok");

/**
 * Uma conexão só faz o papel do conjunto cheio: em produção são dez lotes ao mesmo tempo com a
 * leitura dos interruptores vencida. Lá a espera não tem prazo; aqui tem, para o teste acabar.
 */
async function comUmaConexao(usar: (servico: ReturnType<typeof criarApi>) => Promise<void>) {
  const banco = criarBanco({
    ...ambiente.configuracao("app_service"),
    max: 1,
    connectionTimeoutMillis: 3_000,
  });
  try {
    const interruptores = criarInterruptores({
      conexoes: banco.conexoes,
      relogio: ambiente.relogio,
    });
    await usar(api({ banco, interruptores }));
  } finally {
    await banco.fechar();
  }
}

describe("conexões", () => {
  it("a consulta sozinha confere o interruptor antes de abrir a transação", async () => {
    await comUmaConexao(async (servico) => {
      const resposta = await servico.tratar(
        new Request(`${ORIGEM}/api/v1/consultas/listaDeAnotacoes`, { headers: a.cabecalhos }),
      );
      expect(resposta.status).toBe(200);
    });
  }, 30_000);

  it("o lote não pede uma segunda conexão com a transação aberta", async () => {
    await comUmaConexao(async (servico) => {
      const resposta = await pedir(a, { consultas: [{ nome: "listaDeAnotacoes" }] }, servico);
      expect(resposta.status).toBe(200);
      expect(codigos(((await resposta.json()) as { data: Item[] }).data)).toEqual(["ok"]);
    });
  }, 30_000);
});

describe("aceite e suspensão", () => {
  const comAceite = () => api({ aceitesExigidos: { termos: 1 } });

  it("o lote completo sem aceite não lê nada", async () => {
    const resposta = await pedir(a, { consultas: [{ nome: "listaDeAnotacoes" }] }, comAceite());
    const corpo = await resposta.json();
    expect([resposta.status, corpo]).toMatchObject([403, { error: { code: "aceite_pendente" } }]);
    expect(JSON.stringify(corpo)).not.toContain("de A");
  });

  // O mesmo que as provas da web cobram de toda rota.
  it("sem aceite, o corpo errado também responde aceite_pendente", async () => {
    const resposta = await pedir(a, { operation_id: ambiente.novoId() }, comAceite());
    expect([resposta.status, await resposta.json()]).toMatchObject([
      403,
      { error: { code: "aceite_pendente" } },
    ]);
  });

  it("a conta com exclusão pedida não recebe item nenhum", async () => {
    const suspensa = await ambiente.pessoa();
    await ambiente.comoAdmin(
      `UPDATE accounts SET deletion_requested_at = now(), deletion_due_at = now() + interval '7 days'
       WHERE owner_id = $1`,
      [suspensa.titular],
    );
    const corpo = await (
      await pedir(suspensa, { consultas: [{ nome: "listaDeAnotacoes" }] })
    ).json();
    expect(corpo).toMatchObject({ error: { code: "conta_suspensa" } });
    expect(corpo).not.toHaveProperty("data");
  });
});

describe("um item não alcança o seguinte", () => {
  it("o papel e o titular voltam depois de um item que caiu no meio", async () => {
    const resposta = await pedir(a, {
      consultas: [{ nome: "trocaECai" }, { nome: "quemSou" }, { nome: "listaDeAnotacoes" }],
    });
    const { data } = (await resposta.json()) as { data: Item[] };
    expect(codigos(data)).toEqual(["indisponivel", "ok", "ok"]);
    expect(data[1]?.data).toEqual({ papel: "app_person", titular: a.titular });
    expect(data[2]?.data).toEqual({ anotacoes: ["de A"] });
  });

  it("o registro da falha leva o nome da consulta, e nunca o parâmetro", async () => {
    ambiente.diagnosticos.length = 0;
    await pedir(a, {
      consultas: [
        { nome: "quebradaComParametro", params: { id: "texto-particular-sintetico" } },
        { nome: "nome-inventado-pelo-cliente" },
      ],
    });
    const registros = JSON.stringify(ambiente.diagnosticos);
    expect(registros).toContain("quebradaComParametro");
    expect(registros).not.toContain("texto-particular-sintetico");
    expect(registros).not.toContain("nome-inventado-pelo-cliente");
    expect(registros).not.toContain("tabela_que_nao_existe");
  });

  it("a consulta que só vai sozinha com estimativa é recusada no item, e vai sem ela", async () => {
    const resposta = await pedir(a, {
      consultas: [{ nome: "comEstimativa", params: { estimate: "1" } }, { nome: "comEstimativa" }],
    });
    const { data } = (await resposta.json()) as { data: Item[] };
    expect(codigos(data)).toEqual(["invalido", "ok"]);
  });

  it("a recusa de um item aparece no diagnóstico, sem parâmetro nem texto", async () => {
    ambiente.diagnosticos.length = 0;
    // `listaDeAnotacoes` descarta o que sobra; esta recusa.
    await pedir(a, {
      consultas: [{ nome: "quemSou", params: { sobra: "texto-particular-sintetico" } }],
    });
    const registros = JSON.stringify(ambiente.diagnosticos);
    expect(ambiente.diagnosticos).toContainEqual(
      expect.objectContaining({ nome: "quemSou", codigo: "invalido" }),
    );
    expect(registros).not.toContain("texto-particular-sintetico");
  });
});
