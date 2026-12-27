import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Ambiente, ORIGEM, type Pessoa } from "../../testes/ambiente.ts";
import { criarApi } from "../api.ts";
import type { Sessao } from "../identidade.ts";
import { abrirAnotacoes, novaAnotacao } from "./apoio.ts";

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
});
beforeEach(async () => {
  a = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

function pedido(
  corpo: unknown,
  cabecalhos: Record<string, string> = {},
  caminho = "/api/v1/comandos",
) {
  return new Request(`${ORIGEM}${caminho}`, {
    method: "POST",
    headers: {
      ...a.cabecalhos,
      origin: ORIGEM,
      "content-type": "application/json",
      ...cabecalhos,
    },
    body: typeof corpo === "string" ? corpo : JSON.stringify(corpo),
  });
}
const resposta = async (chamada: Promise<Response>) => {
  const saida = await chamada;
  const corpo = (await saida.json()) as { error?: { code: string } };
  return [saida.status, corpo.error?.code];
};
const enviar = (corpo: unknown, cabecalhos?: Record<string, string>) =>
  resposta(ambiente.api.tratar(pedido(corpo, cabecalhos)));
const nadaGravado = async () =>
  expect(
    await ambiente.comoAdmin("SELECT 1 FROM operation_receipts WHERE owner_id = $1", [a.titular]),
  ).toEqual([]);
const valido = () => a.envelope("criarAnotacao", novaAnotacao("x"));

describe("quem pode pedir", () => {
  it.each([
    ["sem cookie", ""],
    ["com cookie inventado", "better-auth.session_token=inventado.assinatura"],
  ])("recusa pedido %s", async (_caso, cookie) => {
    expect(await enviar(valido(), { cookie })).toEqual([401, "sem_sessao"]);
    await nadaGravado();
  });

  it("recusa sessão de quem não tem conta", async () => {
    await ambiente.comoAdmin("DELETE FROM accounts WHERE owner_id = $1", [a.titular]);

    expect(await enviar(valido())).toEqual([401, "sem_sessao"]);
    expect((await a.consulta("listaDeAnotacoes")).status).toBe(401);
  });

  it.each(["http://outro.exemplo.invalid", ""])("recusa escrita com origem %j", async (origin) => {
    expect(await enviar(valido(), { origin })).toEqual([403, "sem_permissao"]);
    await nadaGravado();
  });

  it("recusa o que a sessão não tem capacidade de fazer, e usa o canal dela", async () => {
    const sessao: Sessao = {
      titular: a.titular,
      canal: "agente",
      cliente: "agente-de-teste",
      doAplicativo: false,
      capacidades: new Set(["anotacoes.ler"]),
    };
    const com = (capacidades: Sessao["capacidades"]) =>
      criarApi({
        ...ambiente.fontes,
        sessoes: { sessaoDe: async () => ({ ...sessao, capacidades }) },
      });

    expect(await resposta(com(sessao.capacidades).tratar(pedido(valido())))).toEqual([
      403,
      "sem_permissao",
    ]);
    await nadaGravado();

    await com(new Set(["anotacoes.escrever"])).tratar(pedido(valido()));
    expect(
      await ambiente.comoAdmin(
        "SELECT channel, client_id FROM operation_receipts WHERE owner_id = $1",
        [a.titular],
      ),
    ).toEqual([{ channel: "agente", client_id: "agente-de-teste" }]);
  });
});

describe("número fora da faixa", () => {
  it.each(["1e999", "-1e999"])("recusa %s sem recibo", async (numero) => {
    expect(await enviar(JSON.stringify(valido()).replace('"x"', numero))).toEqual([
      400,
      "invalido",
    ]);
    await nadaGravado();
  });

  it("não deixa passar por repetição de um envio com o valor vazio", async () => {
    const envelope = a.envelope("criarAnotacao", { changes: { label: { next: null } } });
    const vazio = JSON.stringify(envelope);
    expect(await enviar(vazio)).toEqual([200, undefined]);

    expect(await enviar(vazio.replace('"next":null', '"next":1e999'))).toEqual([400, "invalido"]);
  });
});

describe("o que se recusa antes de gravar", () => {
  it.each([
    ["corpo que não é JSON", "{", {}],
    ["corpo sem o tipo declarado", "{}", { "content-type": "text/plain" }],
    ["corpo grande demais", JSON.stringify({ folga: "x".repeat(300_000) }), {}],
    ["envelope vazio", "{}", {}],
  ])("%s", async (_caso, corpo, cabecalhos) => {
    expect(await enviar(corpo, cabecalhos)).toEqual([400, "invalido"]);
  });

  it.each(["naoExiste", "constructor", "toString"])("comando %s", async (command) => {
    expect(await enviar({ ...valido(), command })).toEqual([400, "invalido"]);
  });

  it.each(["naoExiste", "constructor"])("consulta %s", async (nome) => {
    expect((await a.consulta(nome)).corpo.error.code).toBe("nao_encontrado");
  });

  it("caminho ou método que não existe", async () => {
    expect(await resposta(ambiente.api.tratar(pedido(valido(), {}, "/api/v1/outra")))).toEqual([
      404,
      "nao_encontrado",
    ]);
    expect(
      await resposta(
        ambiente.api.tratar(new Request(`${ORIGEM}/api/v1/comandos`, { headers: a.cabecalhos })),
      ),
    ).toEqual([404, "nao_encontrado"]);
  });

  it("nunca deixa a resposta em cache", async () => {
    expect((await a.consulta("listaDeAnotacoes")).cabecalhos.get("cache-control")).toBe("no-store");
  });
});
