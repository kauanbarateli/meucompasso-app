/** A prévia recebe bytes sintéticos por POST e só lê os dados do titular. */
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
  const estado = () =>
    ambiente.comoAdmin("SELECT * FROM bank_accounts WHERE owner_id = $1 ORDER BY id", [a.titular]);
  const antes = await estado();
  vi.doMock("../servidor/montagem.ts", async (original) => ({
    ...(await original<typeof import("../servidor/montagem.ts")>()),
    montagem: () => ({ fontes: ambiente.fontes }),
  }));
  try {
    const { POST } = await import("../app/api/v1/extratos/previa/route.ts");
    const enviar = (pessoa: Pessoa, account_id = conta) =>
      POST(
        new Request(`${ORIGEM}/api/v1/extratos/previa`, {
          method: "POST",
          headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
          body: JSON.stringify({ ...dados, account_id }),
        }),
      );
    const previa = await enviar(a);
    expect(previa.status).toBe(200);
    expect((await previa.json()).data.linhas).toMatchObject([
      { linha: 2, descricao: "Compra sintética", centavos: -300, situacao: "nova" },
    ]);
    const alheia = await enviar(b);
    const ausente = await enviar(b, ambiente.novoId());
    expect(alheia.status).toBe(404);
    expect(ausente.status).toBe(alheia.status);
    expect(await alheia.json()).toEqual(await ausente.json());
    expect(await estado()).toEqual(antes);
    expect(
      await ambiente.comoAdmin("SELECT * FROM statement_import_batches WHERE owner_id = $1", [
        a.titular,
      ]),
    ).toEqual([]);
    expect(JSON.stringify(ambiente.diagnosticos)).not.toContain("Compra sintética");
  } finally {
    vi.doUnmock("../servidor/montagem.ts");
  }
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
  const dados = (await resposta.json()).data;
  expect(dados.identidadeConta).toBe("nao_confirmada");
  expect(dados.linhas).toMatchObject([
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

it("confere FITID por banco e conta, recua diante de reuso e não grava a prévia", async () => {
  const conta = ambiente.novoId();
  const lote = ambiente.novoId();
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
  await ambiente.comoAdmin(
    `INSERT INTO statement_import_maps (owner_id,account_id,mapping,changed_at,ofx_bank_id,ofx_branch_id,ofx_account_id)
     VALUES ($1,$2,'{}'::jsonb,now(),'001','123','007')`,
    [a.titular, conta],
  );
  await ambiente.comoAdmin(
    `INSERT INTO statement_import_batches (owner_id,id,account_id,created_at,changed_at,changed_channel)
     VALUES ($1,$2,$3,now(),now(),'web')`,
    [a.titular, lote, conta],
  );
  await ambiente.comoAdmin(
    `INSERT INTO statement_import_rows (owner_id,batch_id,account_id,row_number,occurred_on,description,amount_cents,occurrence,action,ofx_bank_id,ofx_branch_id,ofx_account_id,ofx_fitid)
     VALUES ($1,$2,$3,1,'2027-03-18','Nome anterior',-3200,1,'create','001','123','007','f1'),
            ($1,$2,$3,2,'2027-03-18','CSV anterior',-4500,1,'create',NULL,NULL,NULL,NULL)`,
    [a.titular, lote, conta],
  );
  const linha = (id: string, valor: string, nome: string) =>
    `<STMTTRN><DTPOSTED>20270318230000[-3:BRT]</DTPOSTED><TRNAMT>${valor}</TRNAMT><FITID>${id}</FITID><NAME>${nome}</NAME></STMTTRN>`;
  const arquivo = (contaOfx: string, moeda = "BRL") =>
    `<?xml version="1.0"?><OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>${moeda}</CURDEF><BANKACCTFROM><BANKID>001</BANKID><BRANCHID>123</BRANCHID><ACCTID>${contaOfx}</ACCTID></BANKACCTFROM><BANKTRANLIST>${linha("f1", "-32.00", "Nome atualizado")}${linha("repetido", "-1.00", "Primeira")}${linha("repetido", "-2.00", "Segunda")}${linha("outro", "-45.00", "CSV anterior")}</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
  async function enviar(pessoa: Pessoa, contaOfx: string, moeda = "BRL") {
    return criarRotaDaPreviaDeExtrato(ambiente.fontes)(
      new Request(`${ORIGEM}/api/v1/extratos/previa`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify({
          account_id: conta,
          format: "ofx",
          content: Buffer.from(arquivo(contaOfx, moeda)).toString("base64"),
        }),
      }),
    );
  }
  const mesma = await enviar(a, "007");
  expect(mesma.status).toBe(200);
  const dados = (await mesma.json()).data;
  expect(dados.identidadeConta).toBe("correspondente");
  expect(dados.linhas.map((linha: { situacao: string }) => linha.situacao)).toEqual([
    "conhecida",
    "nova",
    "nova",
    "conhecida",
  ]);
  const diferente = (await (await enviar(a, "999")).json()).data;
  expect(diferente.identidadeConta).toBe("divergente");
  expect(diferente.linhas[0].situacao).toBe("nova");
  expect((await enviar(b, "007")).status).toBe(404);
  const contaB = ambiente.novoId();
  expect(
    (
      await b.comando("criarContaBancaria", {
        entity_id: contaB,
        changes: {
          name: { next: "Outra conta sintética" },
          kind: { next: "corrente" },
          initial_cents: { next: 0 },
        },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  const previaB = await criarRotaDaPreviaDeExtrato(ambiente.fontes)(
    new Request(`${ORIGEM}/api/v1/extratos/previa`, {
      method: "POST",
      headers: { ...b.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({
        account_id: contaB,
        format: "ofx",
        content: Buffer.from(arquivo("007")).toString("base64"),
      }),
    }),
  );
  const dadosB = (await previaB.json()).data;
  expect(dadosB.identidadeConta).toBe("nao_confirmada");
  expect(dadosB.linhas[0].situacao).toBe("nova");
  const moeda = await enviar(a, "007", "USD");
  expect(moeda.status).toBe(400);
  expect((await moeda.json()).error.message).toMatch(/moeda.*real|BRL/i);
  const linhas = await ambiente.comoAdmin(
    "SELECT row_number FROM statement_import_rows WHERE owner_id=$1",
    [a.titular],
  );
  expect(linhas).toHaveLength(2);
  expect(JSON.stringify(ambiente.diagnosticos)).not.toContain("Nome atualizado");
  expect(JSON.stringify(ambiente.diagnosticos)).not.toContain('"ofx_fitid"');
});
