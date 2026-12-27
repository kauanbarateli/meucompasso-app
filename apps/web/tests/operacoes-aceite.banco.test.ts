/**
 * A trava do aceite vale para o que a pessoa confirma em outro serviço: nenhum comando nem
 * consulta das operações passa com texto por aceitar, e conferir o aceite não custa consulta.
 */
import { criarApi } from "@app/servidor/api";
import { criarOperacoes, type Operacoes } from "@app/servidor/operacoes";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { exigidos } from "../legal/textos.ts";
import { CONTA } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let operacoes: Operacoes;

beforeAll(async () => {
  operacoes = criarOperacoes({
    banco: { comoPessoa: (titular, trabalho) => ambiente.banco.comoPessoa(titular, trabalho) },
    conectores: [],
    chave: "chave-de-teste",
    ids: { novo: () => ambiente.novoId() },
    relogio: async () => ambiente.relogio.agora(),
  });
  ambiente = await abrirAmbiente({ modulos: [operacoes.modulo], conta: CONTA });
});
afterAll(async () => {
  vi.restoreAllMocks();
  await ambiente?.fechar();
});

async function pedir(pessoa: Pessoa, exige: boolean, caminho: string, corpo?: unknown) {
  const api = criarApi({ ...ambiente.fontes, ...(exige && { aceitesExigidos: exigidos() }) });
  const resposta = await api.tratar(
    new Request(`${ORIGEM}${caminho}`, {
      method: corpo ? "POST" : "GET",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      ...(corpo ? { body: JSON.stringify(corpo) } : {}),
    }),
  );
  return { status: resposta.status, corpo: await resposta.json() };
}

/** Cada comando das operações, com um envio bem formado. */
const envios = (pessoa: Pessoa) => {
  const sobre = { entity_id: ambiente.novoId(), observed_version: 1 };
  const situacao = (seen: string, next: string) => ({ status: { seen, next } });
  return {
    confirmarOperacao: pessoa.envelope("confirmarOperacao", {
      ...sobre,
      changes: {
        ...situacao("proposed", "confirmed"),
        seal: { seen: "resumo", next: "resumo" },
        expired: { seen: false, next: false },
      },
    }),
    cancelarOperacao: pessoa.envelope("cancelarOperacao", {
      ...sobre,
      changes: situacao("proposed", "canceled"),
    }),
    encerrarOperacao: pessoa.envelope("encerrarOperacao", {
      ...sobre,
      changes: situacao("manual_review", "done"),
    }),
    reproporOperacao: pessoa.envelope("reproporOperacao", {
      ...sobre,
      changes: situacao("manual_review", "proposed"),
    }),
    conferirOperacaoDeNovo: pessoa.envelope("conferirOperacaoDeNovo", {
      ...sobre,
      changes: { expired: { seen: true, next: false } },
    }),
  };
};

const consultas = () => ({
  detalheDaOperacao: `?id=${ambiente.novoId()}`,
  historicoDeOperacoes: "",
});

describe("com o aceite pendente", () => {
  it("nenhum comando nem consulta das operações passa", async () => {
    const pessoa = await ambiente.pessoa();
    // Sem isto, um comando novo ficaria de fora sem ninguém notar.
    expect(Object.keys(envios(pessoa)).sort()).toEqual(
      Object.keys(operacoes.modulo.comandos).sort(),
    );
    expect(Object.keys(consultas()).sort()).toEqual(Object.keys(operacoes.modulo.consultas).sort());
    const pendente = { status: 403, corpo: { error: { code: "aceite_pendente" } } };

    for (const [nome, envio] of Object.entries(envios(pessoa))) {
      expect(await pedir(pessoa, true, "/api/v1/comandos", envio), nome).toMatchObject(pendente);
    }
    for (const [nome, entrada] of Object.entries(consultas())) {
      const caminho = `/api/v1/consultas/${nome}${entrada}`;
      expect(await pedir(pessoa, true, caminho), nome).toMatchObject(pendente);
      // Contraprova: sem cobrar aceite, o mesmo pedido chega à consulta.
      expect((await pedir(pessoa, false, caminho)).status, nome).not.toBe(403);
    }
  });

  it("conferir o aceite não acrescenta consulta ao pedido", async () => {
    const pessoa = await ambiente.pessoa();
    await ambiente.comoAdmin(
      `INSERT INTO policy_acceptances (owner_id, document, text_version)
       SELECT $1, d.key, d.value::int FROM json_each_text($2) d`,
      [pessoa.titular, JSON.stringify(exigidos())],
    );
    const idas = vi.spyOn(pg.Client.prototype, "query");
    const contar = async (exige: boolean) => {
      idas.mockClear();
      const resposta = await pedir(pessoa, exige, "/api/v1/consultas/historicoDeOperacoes");
      expect(resposta.status).toBe(200);
      return idas.mock.calls.length;
    };

    const semCobrar = await contar(false);

    expect(semCobrar).toBeGreaterThan(0);
    expect(await contar(true)).toBe(semCobrar);
  });
});
