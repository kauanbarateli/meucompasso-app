/** O cookie é um só para todas as abas: cada pedido diz para qual conta a tela foi montada. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Ambiente, ORIGEM, type Pessoa } from "../../testes/ambiente.ts";
import { abrirAnotacoes, novaAnotacao } from "./apoio.ts";

let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
});
beforeEach(async () => {
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

/** A sessão de `dono`, com a tela dizendo a conta `tela`. */
async function chamar(caminho: string, dono: Pessoa, tela: string | null, corpo?: unknown) {
  const resposta = await ambiente.api.tratar(
    new Request(`${ORIGEM}${caminho}`, {
      method: corpo ? "POST" : "GET",
      headers: {
        cookie: dono.cookie,
        ...(tela !== null && { "x-app-account": tela }),
        ...(corpo !== undefined && { origin: ORIGEM, "content-type": "application/json" }),
      },
      ...(corpo !== undefined && { body: JSON.stringify(corpo) }),
    }),
  );
  const dados = (await resposta.json()) as {
    error?: { code: string };
    receipt?: { result: string };
  };
  return { status: resposta.status, ...dados };
}

const gravado = () =>
  ambiente.comoAdmin(`SELECT owner_id FROM operation_receipts WHERE owner_id = ANY($1)`, [
    [a.titular, b.titular],
  ]);

const escrita = () => a.envelope("criarAnotacao", novaAnotacao("rascunho de A"));
const leitura = () => "/api/v1/consultas/listaDeAnotacoes";

describe("conta do pedido", () => {
  it("atende quando a conta da tela é a da sessão", async () => {
    const resposta = await chamar("/api/v1/comandos", a, a.titular, escrita());

    expect(resposta).toMatchObject({ status: 200, receipt: { result: "applied" } });
  });

  it("recusa o rascunho de uma conta com a sessão de outra, sem recibo e sem gravar", async () => {
    // A tela de A, depois de alguém entrar como B em outra aba.
    const resposta = await chamar("/api/v1/comandos", b, a.titular, escrita());

    expect(resposta).toMatchObject({ status: 401, error: { code: "sem_sessao" } });
    expect(resposta.receipt).toBeUndefined();
    expect(await gravado()).toEqual([]);
  });

  it("não entrega a uma tela os dados de outra conta", async () => {
    await b.comando("criarAnotacao", novaAnotacao("de B"));

    const resposta = await chamar(leitura(), b, a.titular);

    expect(resposta).toMatchObject({ status: 401, error: { code: "sem_sessao" } });
    expect(JSON.stringify(resposta)).not.toContain("de B");
  });

  it.each([
    ["que não é um identificador", "conta-de-a"],
    ["de uma conta que não existe", "01a5f3c0-0000-7000-8000-000000000000"],
  ])("responde ao cabeçalho %s como ao de outra pessoa", async (_caso, tela) => {
    const deOutra = await chamar("/api/v1/comandos", a, b.titular, escrita());

    const resposta = await chamar("/api/v1/comandos", a, tela, escrita());

    // Só o identificador do pedido muda de uma para a outra.
    expect({ status: resposta.status, error: resposta.error }).toEqual({
      status: deOutra.status,
      error: deOutra.error,
    });
    expect(resposta).toMatchObject({ status: 401, error: { code: "sem_sessao" } });
    expect(resposta.receipt).toBeUndefined();
    expect(await chamar(leitura(), a, tela)).toMatchObject({ status: 401 });
    expect(await gravado()).toEqual([]);
  });

  it.each([
    ["escrita", () => chamar("/api/v1/comandos", a, null, escrita())],
    ["leitura", () => chamar(leitura(), a, null)],
  ])("com cookie, recusa a %s que não diz a conta", async (_caso, pedir) => {
    expect(await pedir()).toMatchObject({ status: 400, error: { code: "invalido" } });
    expect(await gravado()).toEqual([]);
  });
});
