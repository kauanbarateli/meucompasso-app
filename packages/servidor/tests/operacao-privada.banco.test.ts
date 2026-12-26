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

function montar(sessao?: Sessao) {
  const modulo = definirServidor({
    ...anotacoes,
    liberado: (titular) => titular === a.titular || titular === b.titular,
    comandos: { [comandoPrivado]: { ...criacao, soNoAplicativo: true } },
    consultas: { [consultaPrivada]: { ...leitura, soNoAplicativo: true } },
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

  it.each(["agente", "timbro", "mac"] as const)(
    "recusa o cliente %s mesmo com todas as capacidades nomeadas",
    async (canal) => {
      const api = montar({
        titular: a.titular,
        canal,
        cliente: "sintetico",
        capacidades: new Set([
          "anotacoes.ler",
          "anotacoes.escrever",
          consultaPrivada,
          comandoPrivado,
        ]),
      });
      const respostas = await Promise.all([
        api.tratar(consulta(consultaPrivada, a)),
        api.tratar(comando(a, a.envelope(comandoPrivado, novaAnotacao("externa")))),
        api.tratar(consulta("listaDeAnotacoes", a), { consultasAdicionais: [consultaPrivada] }),
      ]);
      for (const resposta of respostas) {
        expect(resposta.status).toBe(403);
        expect(await resposta.json()).toMatchObject({ error: { code: "sem_permissao" } });
      }
    },
  );

  it("responde à conta fora da lista como para uma operação inexistente", async () => {
    const api = montar();
    const envelope = fora.envelope(comandoPrivado, novaAnotacao("fora da lista"));
    const inicio = ambiente.diagnosticos.length;
    const comparacoes = [
      [comando(fora, envelope), comando(fora, { ...envelope, command: "comandoInexistente" }), 400],
      [consulta(consultaPrivada, fora), consulta("consultaInexistente", fora), 404],
    ] as const;
    for (const [privado, inexistente, status] of comparacoes) {
      const resposta = await api.tratar(privado);
      const referencia = await api.tratar(inexistente);
      expect(resposta.status).toBe(status);
      expect(resposta.status).toBe(referencia.status);
      expect(await resposta.text()).toBe(await referencia.text());
    }
    const adicionais = (nome: string) =>
      api.tratar(consulta("listaDeAnotacoes", fora), { consultasAdicionais: [nome] });
    const resposta = await adicionais(consultaPrivada);
    expect(resposta.status).toBe(404);
    expect(await resposta.text()).toBe(await (await adicionais("consultaInexistente")).text());
    expect(
      await ambiente.comoAdmin("SELECT 1 FROM operation_receipts WHERE owner_id = $1", [
        fora.titular,
      ]),
    ).toEqual([]);
    expect(
      await ambiente.comoAdmin("SELECT 1 FROM change_log WHERE owner_id = $1", [fora.titular]),
    ).toEqual([]);
    const nomes = ambiente.diagnosticos.slice(inicio).map(({ nome }) => nome);
    expect(nomes).not.toContain(comandoPrivado);
    expect(nomes).not.toContain(consultaPrivada);
  });

  it("grava com recibo, repete sem duplicar e isola as contas liberadas", async () => {
    const api = montar();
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
    const dados = async (pessoa: Pessoa) =>
      (await api.tratar(consulta(consultaPrivada, pessoa))).json();
    expect(await dados(a)).toMatchObject({ data: { anotacoes: [] } });
    expect(await dados(b)).toMatchObject({ data: { anotacoes: ["só da conta B"] } });
  });
});
