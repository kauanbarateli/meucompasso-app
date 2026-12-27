import { afterAll, beforeAll, describe, expect, expectTypeOf, it } from "vitest";
import { type Ambiente, ORIGEM, type Pessoa } from "../../testes/ambiente.ts";
import { criarApi } from "../api.ts";
import type { Sessao } from "../identidade.ts";
import { type Comando, type Consulta, definirServidor } from "../modulo.ts";
import { abrirAnotacoes, anotacoes, novaAnotacao } from "./apoio.ts";

let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
let fora: Pessoa;

beforeAll(async () => {
  ambiente = await abrirAnotacoes();
  [a, b, fora] = await Promise.all([ambiente.pessoa(), ambiente.pessoa(), ambiente.pessoa()]);
});
afterAll(() => ambiente?.fechar());

const consultaPrivada = "listaPrivada";
const comandoPrivado = "criarPrivado";
const { capacidade: _escrever, ...criacao } = anotacoes.comandos.criarAnotacao;
const { capacidade: _ler, ...leitura } = anotacoes.consultas.listaDeAnotacoes;

function montar(sessao?: Sessao, exigirCapacidadeDoAplicativo = false) {
  const modulo = definirServidor({
    ...anotacoes,
    liberado: (titular) => titular === a.titular || titular === b.titular,
    comandos: {
      [comandoPrivado]: {
        ...criacao,
        soNoAplicativo: true,
        ...(exigirCapacidadeDoAplicativo && { capacidadeDoAplicativo: "anotacoes.escrever" }),
      },
    },
    consultas: {
      [consultaPrivada]: {
        ...leitura,
        soNoAplicativo: true,
        ...(exigirCapacidadeDoAplicativo && { capacidadeDoAplicativo: "anotacoes.ler" }),
      },
    },
  });
  return criarApi({
    ...ambiente.fontes,
    ids: { novo: () => a.titular },
    sessoes: sessao ? { sessaoDe: async () => sessao } : ambiente.identidade,
    modulos: [modulo, anotacoes],
  });
}

const consulta = (nome: string, pessoa: Pessoa) =>
  new Request(`${ORIGEM}/api/v1/consultas/${nome}`, { headers: pessoa.cabecalhos });

const comando = (pessoa: Pessoa, envelope: unknown) =>
  new Request(`${ORIGEM}/api/v1/comandos`, {
    method: "POST",
    headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
    body: JSON.stringify(envelope),
  });

describe("operações reservadas ao aplicativo", () => {
  it("obriga comando e consulta a declarar uma forma de acesso", () => {
    type DuasFormas = { capacidade: string; soNoAplicativo: true };
    expectTypeOf<typeof criacao>().not.toExtend<Comando>();
    expectTypeOf<typeof criacao & DuasFormas>().not.toExtend<Comando>();
    expectTypeOf<typeof leitura>().not.toExtend<Consulta<object, { label: string }[]>>();
    expectTypeOf<typeof leitura & DuasFormas>().not.toExtend<
      Consulta<object, { label: string }[]>
    >();
  });

  /**
   * Consulta, comando e adicionais respondem como o que não existe, sem gravar nem deixar o nome no
   * diagnóstico. Quem é de fora não descobre se a conta tem o que está reservado.
   */
  async function comoInexistente(api: ReturnType<typeof montar>, pessoa: Pessoa) {
    const envelope = pessoa.envelope(comandoPrivado, novaAnotacao("de fora"));
    const inicio = ambiente.diagnosticos.length;
    const adicionais = (nome: string) =>
      api.tratar(consulta("listaDeAnotacoes", pessoa), { consultasAdicionais: [nome] });
    const comparacoes = [
      [
        () => api.tratar(comando(pessoa, envelope)),
        () => api.tratar(comando(pessoa, { ...envelope, command: "comandoInexistente" })),
        400,
      ],
      [
        () => api.tratar(consulta(consultaPrivada, pessoa)),
        () => api.tratar(consulta("consultaInexistente", pessoa)),
        404,
      ],
      [() => adicionais(consultaPrivada), () => adicionais("consultaInexistente"), 404],
    ] as const;
    for (const [privado, inexistente, status] of comparacoes) {
      const resposta = await privado();
      const referencia = await inexistente();
      expect([resposta.status, referencia.status]).toEqual([status, status]);
      expect(await resposta.text()).toBe(await referencia.text());
    }
    const nomes = ambiente.diagnosticos.slice(inicio).map(({ nome }) => nome);
    expect(nomes).not.toContain(comandoPrivado);
    expect(nomes).not.toContain(consultaPrivada);
  }

  it.each(["agente", "timbro", "mac"] as const)(
    "para o cliente %s, mesmo com as capacidades nomeadas, a operação não existe",
    async (canal) => {
      const api = montar({
        titular: a.titular,
        canal,
        cliente: "sintetico",
        doAplicativo: false,
        capacidades: new Set([
          "anotacoes.ler",
          "anotacoes.escrever",
          consultaPrivada,
          comandoPrivado,
        ]),
      });
      await comoInexistente(api, a);
    },
  );

  it("uma capacidade própria restringe o aparelho sem abrir a operação a outros clientes", async () => {
    const sessao = {
      titular: a.titular,
      cliente: "sintetico",
      canal: "mac",
      doAplicativo: true,
    } as const;
    const ler = "anotacoes.ler";
    const escrever = "anotacoes.escrever";
    const envelope = a.envelope(comandoPrivado, novaAnotacao("do aplicativo"));
    const soLeitura = montar({ ...sessao, capacidades: new Set([ler]) }, true);
    expect((await soLeitura.tratar(consulta(consultaPrivada, a))).status).toBe(200);
    expect((await soLeitura.tratar(comando(a, envelope))).status).toBe(403);
    const comAceite = montar({ ...sessao, capacidades: new Set([ler, escrever]) }, true);
    const resposta = await comAceite.tratar(comando(a, envelope));
    expect(resposta.status).toBe(200);
    await expect(resposta.json()).resolves.toMatchObject({ receipt: { result: "applied" } });
    await comoInexistente(
      montar({ ...sessao, doAplicativo: false, capacidades: new Set([ler, escrever]) }, true),
      a,
    );
  });

  it("responde à conta fora da lista como para uma operação inexistente", async () => {
    await comoInexistente(montar(), fora);
    expect(
      await ambiente.comoAdmin("SELECT 1 FROM operation_receipts WHERE owner_id = $1", [
        fora.titular,
      ]),
    ).toEqual([]);
    expect(
      await ambiente.comoAdmin("SELECT 1 FROM change_log WHERE owner_id = $1", [fora.titular]),
    ).toEqual([]);
  });

  it("grava com recibo, repete sem duplicar e isola as contas liberadas", async () => {
    const api = montar();
    const dados = async (pessoa: Pessoa) =>
      (await api.tratar(consulta(consultaPrivada, pessoa))).json() as Promise<{ data: unknown }>;
    const antesDeA = (await dados(a)).data;
    const segredo = "marcador-sintetico";
    const envelope = b.envelope(comandoPrivado, novaAnotacao("só da conta B", segredo));
    const gravacao = await api.tratar(comando(b, envelope));
    const repeticao = await api.tratar(comando(b, envelope));
    expect(gravacao.status).toBe(200);
    const corpo = await gravacao.text();
    expect(JSON.parse(corpo)).toMatchObject({ receipt: { result: "applied", version: 1 } });
    expect(await repeticao.text()).toBe(corpo);
    expect(corpo).not.toContain(segredo);
    const diario = await ambiente.comoAdmin("SELECT * FROM change_log WHERE owner_id = $1", [
      b.titular,
    ]);
    expect(diario).toHaveLength(1);
    expect(JSON.stringify(diario)).not.toContain(segredo);
    expect((await dados(a)).data).toEqual(antesDeA);
    expect(JSON.stringify(await dados(a))).not.toContain("só da conta B");
    expect(await dados(b)).toMatchObject({ data: { anotacoes: ["só da conta B"] } });
  });
});

it("trocar a autorização do mesmo comando não muda o recibo nem a gravação", async () => {
  const pessoa = await ambiente.pessoa();
  const operacao = pessoa.envelope("criarAnotacao", novaAnotacao("sintética"));
  const primeira = await pessoa.enviar({ ...operacao, authorization: "passe-sintetico-um" });
  const outra = await pessoa.enviar({ ...operacao, authorization: "passe-sintetico-dois" });
  expect(primeira.corpo.receipt.result).toBe("applied");
  expect(outra.corpo.receipt).toEqual(primeira.corpo.receipt);
  expect(JSON.stringify([primeira.corpo, outra.corpo, ambiente.diagnosticos])).not.toContain(
    "passe-sintetico",
  );
  const consulta = await pessoa.consulta("listaDeAnotacoes");
  expect(consulta.corpo.data.anotacoes).toEqual([{ label: "sintética" }]);
});
