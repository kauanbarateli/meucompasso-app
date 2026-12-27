/** A prévia recebe bytes sintéticos por POST e só lê os dados do titular. */
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterEach, beforeEach, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";
import { criarRotaDaPreviaDeExtrato } from "../servidor/previa-de-extrato.ts";

let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
beforeEach(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
});
afterEach(() => ambiente?.fechar());

it("confere no serviço, sem gravar nem revelar a conta para outra pessoa", async () => {
  const conta = ambiente.novoId();
  expect(
    (
      await a.comando("criarContaBancaria", {
        entity_id: conta,
        changes: {
          name: { next: "Banco de prova" },
          kind: { next: "corrente" },
          initial_cents: { next: 0 },
        },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  const dados = {
    account_id: conta,
    content: Buffer.from("data;descricao;valor\n16/03/2026;Compra sintética;-3,00\n").toString(
      "base64",
    ),
    mapping: {
      colunas: { dia: 0, descricao: 1, valor: 2 },
      data: "dia_mes_ano",
      decimal: ",",
      sinalPositivo: "entrada",
      primeiraLinha: "cabecalho",
    },
  };
  const enviar = (pessoa: Pessoa) =>
    criarRotaDaPreviaDeExtrato(ambiente.fontes)(
      new Request(`${ORIGEM}/api/v1/extratos/previa`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(dados),
      }),
    );
  const previa = await enviar(a);
  expect(previa.status).toBe(200);
  expect((await previa.json()).data.linhas).toMatchObject([
    { linha: 2, descricao: "Compra sintética", centavos: -300, situacao: "nova" },
  ]);
  expect((await enviar(b)).status).toBe(404);
  expect(
    await ambiente.comoAdmin("SELECT * FROM statement_import_batches WHERE owner_id = $1", [
      a.titular,
    ]),
  ).toEqual([]);
  expect(JSON.stringify(ambiente.diagnosticos)).not.toContain("Compra sintética");
});

it("recusa arquivo maior que dois milhões de bytes, origem alheia e conta trocada", async () => {
  const tratar = criarRotaDaPreviaDeExtrato(ambiente.fontes);
  const dados = {
    account_id: ambiente.novoId(),
    content: Buffer.alloc(2_000_001).toString("base64"),
    mapping: {
      colunas: { dia: 0, descricao: 1, valor: 2 },
      data: "dia_mes_ano",
      decimal: ",",
      sinalPositivo: "entrada",
      primeiraLinha: "cabecalho",
    },
  };
  const pedido = (headers: Record<string, string>) =>
    new Request(`${ORIGEM}/api/v1/extratos/previa`, {
      method: "POST",
      headers: { ...a.cabecalhos, origin: ORIGEM, "content-type": "application/json", ...headers },
      body: JSON.stringify(dados),
    });
  expect((await tratar(pedido({}))).status).toBe(400);
  expect((await tratar(pedido({ origin: "https://alheia.invalid" }))).status).toBe(403);
  expect((await tratar(pedido({ "x-app-account": b.titular }))).status).toBe(401);
  expect(
    await ambiente.comoAdmin("SELECT * FROM statement_import_batches WHERE owner_id = $1", [
      a.titular,
    ]),
  ).toEqual([]);
});

it("OFX e CSV passam pela mesma conferência e preservam erro por linha", async () => {
  const conta = ambiente.novoId();
  expect(
    (
      await a.comando("criarContaBancaria", {
        entity_id: conta,
        changes: {
          name: { next: "Banco sintético" },
          kind: { next: "corrente" },
          initial_cents: { next: 0 },
        },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  const ofx = `<?xml version="1.0"?><OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>BRL</CURDEF><BANKACCTFROM><BANKID>001</BANKID><ACCTID>7</ACCTID></BANKACCTFROM><BANKTRANLIST><STMTTRN><DTPOSTED>20260316</DTPOSTED><TRNAMT>-3.00</TRNAMT><FITID>x1</FITID><NAME>Compra sintética</NAME></STMTTRN><STMTTRN><DTPOSTED>20260231</DTPOSTED><TRNAMT>-3.00</TRNAMT><NAME>Erro sintético</NAME></STMTTRN></BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
  const resposta = await criarRotaDaPreviaDeExtrato(ambiente.fontes)(
    new Request(`${ORIGEM}/api/v1/extratos/previa`, {
      method: "POST",
      headers: { ...a.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({
        account_id: conta,
        format: "ofx",
        content: Buffer.from(ofx).toString("base64"),
      }),
    }),
  );
  expect(resposta.status).toBe(200);
  expect((await resposta.json()).data.linhas).toMatchObject([
    { linha: 1, descricao: "Compra sintética", centavos: -300, situacao: "nova" },
    { linha: 2, erro: "data_invalida", situacao: "erro" },
  ]);
});

it("cliente de fora não alcança a prévia mesmo com capacidade de finanças", async () => {
  const pedido = new Request(`${ORIGEM}/api/v1/extratos/previa`, {
    method: "POST",
    headers: { ...a.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
    body: "{}",
  });
  const sessao = await ambiente.fontes.sessoes.sessaoDe(pedido, ambiente.relogio.agora());
  if (!sessao) throw new Error("Sessão sintética ausente.");
  const rota = criarRotaDaPreviaDeExtrato({
    ...ambiente.fontes,
    sessoes: {
      sessaoDe: async () => ({
        ...sessao,
        doAplicativo: false,
        capacidades: new Set(["financas.ler"]),
      }),
    },
  });
  expect((await rota(pedido)).status).toBe(404);
});
