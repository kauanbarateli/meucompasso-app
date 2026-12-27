/** Confirmar e reverter o lote do extrato (MC20-01 e MC20-02), pela API e só com dados sintéticos. */
import {
  respostaDaPreviaDeExtrato,
  respostaDasImportacoes,
  respostaDoExtrato,
} from "@app/financas/contrato";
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

const campos = (dados: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(dados).map(([nome, next]) => [nome, { next }]));

async function contaBancaria(pessoa: Pessoa) {
  const id = ambiente.novoId();
  const feito = await pessoa.comando("criarContaBancaria", {
    entity_id: id,
    changes: campos({ name: "Banco sintético", kind: "corrente", initial_cents: 0 }),
  });
  expect(feito.corpo.receipt.result).toBe("applied");
  return id;
}

async function contaAPagar(valor = 11_990, vencimento = "2026-03-18") {
  const id = ambiente.novoId();
  const feito = await a.comando("criarContaAPagar", {
    entity_id: id,
    changes: campos({
      name: "Energia sintética",
      amount_cents: valor,
      due_on: vencimento,
      alert_time: null,
    }),
  });
  expect(feito.corpo.receipt.result).toBe("applied");
  return id;
}

async function lancamentoManual(conta: string, valor: number, descricao = "Feito à mão") {
  const id = ambiente.novoId();
  const feito = await a.comando("criarLancamento", {
    entity_id: id,
    changes: campos({
      kind: "saida",
      amount_cents: valor,
      occurred_on: "2026-03-16",
      description: descricao,
      category: null,
      account_id: conta,
      destination_id: null,
    }),
  });
  expect(feito.corpo.receipt.result).toBe("applied");
  return id;
}

const MAPA = {
  colunas: { dia: 0, descricao: 1, valor: 2 },
  data: "dia_mes_ano",
  decimal: ",",
  sinalPositivo: "entrada",
  primeiraLinha: "cabecalho",
  separador: ";",
} as const;
const base64 = (texto: string) => Buffer.from(texto).toString("base64");
/** A primeira linha de dados é a 2 na prévia. */
const csv = (...linhas: string[]) => base64(`data;descricao;valor\n${linhas.join("\n")}\n`);

const emCsv = (conta: string, content: string, choices: object[] = [], id = ambiente.novoId()) => ({
  entity_id: id,
  changes: campos({ account_id: conta, format: "csv", content, mapping: MAPA, choices }),
});
const emOfx = (conta: string, content: string, choices: object[] = [], id = ambiente.novoId()) => ({
  entity_id: id,
  changes: campos({ account_id: conta, format: "ofx", content, choices }),
});
/** A linha 2 do CSV é a primeira de dados; no OFX, a primeira transação é a linha 1. */
const vincular = (line: number, alvo: string, versao = 1) => ({
  line,
  action: "vincular",
  target_id: alvo,
  target_version: versao,
});
const importar = (dados: Record<string, unknown>, pessoa = a) =>
  pessoa.comando("importarExtrato", dados);
const reverter = (lote: string, versao = 1, pessoa = a) =>
  pessoa.comando("reverterExtrato", {
    entity_id: lote,
    observed_version: versao,
    changes: { reverted: { seen: false, next: true } },
  });

/** OFX 2 em XML, que diz a própria codificação. */
const ofx = (transacoes: [string, string, string, string?][], moeda = "BRL", numero = "0007") =>
  base64(
    `<?xml version="1.0" encoding="UTF-8"?><OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>${moeda}</CURDEF><BANKACCTFROM><BANKID>001</BANKID><BRANCHID>1234</BRANCHID><ACCTID>${numero}</ACCTID><ACCTTYPE>CHECKING</ACCTTYPE></BANKACCTFROM><BANKTRANLIST>${transacoes
      .map(
        ([fitid, valor, nome, dia = "20260316"]) =>
          `<STMTTRN><DTPOSTED>${dia}</DTPOSTED><TRNAMT>${valor}</TRNAMT><FITID>${fitid}</FITID><NAME>${nome}</NAME></STMTTRN>`,
      )
      .join("")}</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`,
  );

const extrato = async (pessoa = a) =>
  respostaDoExtrato.parse((await pessoa.consulta("extratoDoMes", { mes: "2026-03" })).corpo.data);
const importacoes = async (conta: string, pessoa = a) =>
  respostaDasImportacoes.parse(
    (await pessoa.consulta("importacoesDeExtrato", { id: conta })).corpo.data,
  );
const lotesGravados = () =>
  ambiente.comoAdmin("SELECT id FROM statement_import_batches WHERE owner_id = $1", [a.titular]);
const baixasValendo = (conta: string) =>
  ambiente.comoAdmin<{ paid_on: string }>(
    "SELECT paid_on::text FROM bill_payments WHERE owner_id = $1 AND bill_id = $2 AND undone_at IS NULL",
    [a.titular, conta],
  );
const lancadosNoBanco = () =>
  ambiente.comoAdmin<{ id: string; account_id: string | null; version: number }>(
    "SELECT id, account_id, version FROM ledger_entries WHERE owner_id = $1 AND deleted_at IS NULL",
    [a.titular],
  );
const identidadeNaConta = (conta: string) =>
  ambiente.comoAdmin(
    "SELECT ofx_bank_id, ofx_account_id FROM statement_import_maps WHERE owner_id = $1 AND account_id = $2",
    [a.titular, conta],
  );
const diario = () =>
  ambiente.comoAdmin<{ entity_type: string; entity_id: string; entity_version: number }>(
    "SELECT entity_type, entity_id, entity_version FROM change_log WHERE owner_id = $1 ORDER BY change_number",
    [a.titular],
  );

/** A prévia, como o aplicativo a pede. */
async function previa(conta: string, arquivo: Record<string, unknown>) {
  const resposta = await criarRotaDaPreviaDeExtrato(ambiente.fontes)(
    new Request(`${ORIGEM}/api/v1/extratos/previa`, {
      method: "POST",
      headers: { ...a.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({ account_id: conta, ...arquivo }),
    }),
  );
  return respostaDaPreviaDeExtrato.parse((await resposta.json()).data);
}

const PAPELARIA = "16/03/2026;Papelaria sintética;-32,00";

it("o mesmo arquivo duas vezes não muda o total, e duas compras iguais no dia são duas", async () => {
  const conta = await contaBancaria(a);
  const pedido = a.envelope("importarExtrato", emCsv(conta, csv(PAPELARIA, PAPELARIA)));
  const primeira = await a.enviar(pedido);
  expect(primeira.corpo.receipt).toMatchObject({ result: "applied", version: 1 });
  expect((await a.enviar(pedido)).corpo.receipt).toEqual(primeira.corpo.receipt);

  const outra = await importar(emCsv(conta, csv(PAPELARIA, PAPELARIA)));
  expect(outra.corpo.receipt).toMatchObject({ result: "rejected", code: "extrato_ja_importado" });
  const depois = await extrato();
  expect(depois.saldo).toBe(-6_400);
  expect(depois.lancamentos).toHaveLength(2);
  expect(await importacoes(conta)).toMatchObject({
    formato: MAPA,
    lotes: [{ version: 1, revertido: false, gravados: 2, vinculados: 0, conhecidos: 0, erros: 0 }],
  });

  // Um arquivo que traz a terceira compra igual grava só ela.
  ambiente.relogio.avancar(1_000);
  const mais = await importar(emCsv(conta, csv(PAPELARIA, PAPELARIA, PAPELARIA)));
  expect(mais.corpo.receipt.result).toBe("applied");
  expect((await extrato()).saldo).toBe(-9_600);
  expect((await importacoes(conta))?.lotes[0]).toMatchObject({ gravados: 1, conhecidos: 2 });
});

it("dois aparelhos confirmando ao mesmo tempo: um grava, o outro ouve que já foi", async () => {
  const conta = await contaBancaria(a);
  const respostas = await Promise.all([
    importar(emCsv(conta, csv(PAPELARIA))),
    importar(emCsv(conta, csv(PAPELARIA))),
  ]);
  const recibos = respostas.map(({ corpo }) => `${corpo.receipt.result}:${corpo.receipt.code}`);
  expect(recibos.sort()).toEqual(["applied:null", "rejected:extrato_ja_importado"]);
  expect((await extrato()).lancamentos).toHaveLength(1);
  expect(await lotesGravados()).toHaveLength(1);
});

it("conta em aberto vinculada recebe a baixa na data do extrato e não vira outra saída", async () => {
  const conta = await contaBancaria(a);
  const energia = await contaAPagar();
  const arquivo = csv("16/03/2026;DEB AUTOMATICO ENERGIA;-119,90");

  const semDecidir = await importar(emCsv(conta, arquivo));
  expect(semDecidir.corpo.receipt).toMatchObject({ code: "vinculo_sem_decisao" });
  expect(await lotesGravados()).toEqual([]);

  const feito = await importar(
    emCsv(conta, arquivo, [{ line: 2, action: "vincular", target_id: energia, target_version: 1 }]),
  );
  expect(feito.corpo.receipt.result).toBe("applied");
  expect(await baixasValendo(energia)).toEqual([{ paid_on: "2026-03-16" }]);
  expect((await extrato()).lancamentos).toMatchObject([
    { valor: 11_990, dia: "2026-03-16", descricao: "Energia sintética", daBaixa: true },
  ]);
  expect((await importacoes(conta))?.lotes).toMatchObject([
    { gravados: 0, vinculados: 1, baixas: 1 },
  ]);
  // O lote, o lançamento da baixa e a conta chegam a quem guarda cópia.
  const mudou = await diario();
  const lancado = (await extrato()).lancamentos[0];
  expect(mudou).toEqual(
    expect.arrayContaining([
      { entity_type: "lancamento", entity_id: lancado?.id, entity_version: 1 },
      { entity_type: "contaapagar", entity_id: energia, entity_version: 2 },
    ]),
  );
});

it("o que mudou entre a prévia e a confirmação recusa o lote inteiro", async () => {
  const conta = await contaBancaria(a);
  const energia = await contaAPagar();
  const arquivo = csv(PAPELARIA, "16/03/2026;DEB ENERGIA;-119,90");
  const recusado = await importar(
    emCsv(conta, arquivo, [{ line: 3, action: "vincular", target_id: energia, target_version: 2 }]),
  );
  expect(recusado.corpo.receipt).toMatchObject({ result: "rejected", code: "vinculo_mudou" });
  expect((await extrato()).lancamentos).toEqual([]);
  expect(await lotesGravados()).toEqual([]);

  const foraDoArquivo = await importar(emCsv(conta, arquivo, [{ line: 9, action: "ignorar" }]));
  expect(foraDoArquivo.corpo.receipt).toMatchObject({ code: "escolha_invalida" });
});

it("baixa em data futura não entra, nem as outras linhas do lote", async () => {
  const conta = await contaBancaria(a);
  const energia = await contaAPagar();
  const recusado = await importar(
    emCsv(conta, csv(PAPELARIA, "17/03/2026;DEB ENERGIA;-119,90"), [
      { line: 3, action: "vincular", target_id: energia, target_version: 1 },
    ]),
  );
  expect(recusado.corpo.receipt).toMatchObject({ code: "pagamento_no_futuro" });
  expect((await extrato()).lancamentos).toEqual([]);
});

it("uma linha com erro não impede as outras, e a linha ignorada não entra", async () => {
  const conta = await contaBancaria(a);
  const feito = await importar(
    emCsv(
      conta,
      csv(
        PAPELARIA,
        "31/02/2026;Data impossível;-1,00",
        "16/03/2026;Outra;-2,00",
        "16/03/2026;Com\u0000nulo;-3,00",
      ),
      [{ line: 4, action: "ignorar" }],
    ),
  );
  expect(feito.corpo.receipt.result).toBe("applied");
  expect((await extrato()).lancamentos.map(({ descricao }) => descricao)).toEqual([
    "Papelaria sintética",
  ]);
  expect((await importacoes(conta))?.lotes).toMatchObject([
    { gravados: 1, erros: 2, ignorados: 1 },
  ]);
});

it("uma falha no meio não deixa lote pela metade", async () => {
  const conta = await contaBancaria(a);
  await ambiente.comoAdmin(`
    CREATE FUNCTION falhar_linha_do_extrato() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.description = 'Falha sintética' THEN RAISE EXCEPTION 'falha sintética'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER falhar_linha_do_extrato BEFORE INSERT ON ledger_entries
      FOR EACH ROW EXECUTE FUNCTION falhar_linha_do_extrato();
  `);
  // A falha vem na segunda instrução: a primeira já tinha escrito 500 linhas.
  const linhas = Array.from({ length: 600 }, (_, n) => `16/03/2026;Compra ${n};-1,00`);
  const resposta = await importar(emCsv(conta, csv(...linhas, "16/03/2026;Falha sintética;-1,00")));
  expect(resposta.status).toBe(503);
  expect((await extrato()).lancamentos).toEqual([]);
  expect(await lotesGravados()).toEqual([]);
  expect((await diario()).filter(({ entity_type }) => entity_type === "lancamento")).toEqual([]);
});

it("reverter desfaz só o que o lote fez e diz o que ficou", async () => {
  const conta = await contaBancaria(a);
  await lancamentoManual(conta, 100);
  const jaLancado = await lancamentoManual(conta, 5_000, "Mercado anotado");
  const energia = await contaAPagar();
  const arquivo = csv(
    PAPELARIA,
    "16/03/2026;Farmácia sintética;-8,00",
    "16/03/2026;DEB ENERGIA;-119,90",
    "16/03/2026;MERCADO;-50,00",
  );
  const escolhas = [vincular(4, energia), vincular(5, jaLancado)];
  const lote = ambiente.novoId();
  expect((await importar(emCsv(conta, arquivo, escolhas, lote))).corpo.receipt.result).toBe(
    "applied",
  );
  const importado = (await extrato()).lancamentos;
  expect(importado).toHaveLength(5);
  const farmacia = importado.find(({ descricao }) => descricao === "Farmácia sintética");
  const papelaria = importado.find(({ descricao }) => descricao === "Papelaria sintética");
  if (!farmacia || !papelaria) throw new Error("Lançamento sintético ausente.");
  const editado = await a.comando("editarLancamento", {
    entity_id: farmacia.id,
    observed_version: farmacia.version,
    changes: { description: { seen: farmacia.descricao, next: "Alterado depois" } },
  });
  expect(editado.corpo.receipt.result).toBe("applied");

  const antes = (await diario()).length;
  expect((await reverter(lote)).corpo.receipt).toMatchObject({ result: "applied", version: 2 });
  expect((await extrato()).lancamentos.map(({ descricao }) => descricao).sort()).toEqual([
    "Alterado depois",
    "Feito à mão",
    "Mercado anotado",
  ]);
  expect(await baixasValendo(energia)).toEqual([]);
  expect((await importacoes(conta))?.lotes).toMatchObject([
    {
      version: 2,
      revertido: true,
      // A papelaria e a baixa saíram; o vínculo com o mercado se desfez.
      desfeitos: 3,
      mantidos: [{ linha: 3, descricao: "Farmácia sintética", centavos: -800, motivo: "alterado" }],
    },
  ]);
  const mudou = (await diario()).slice(antes);
  expect(mudou).toEqual(
    expect.arrayContaining([
      { entity_type: "lancamento", entity_id: papelaria.id, entity_version: 2 },
      { entity_type: "contaapagar", entity_id: energia, entity_version: 3 },
      { entity_type: "lote_extrato", entity_id: lote, entity_version: 2 },
    ]),
  );

  // O texto do banco só fica na linha que ficou.
  expect(
    await ambiente.comoAdmin(
      "SELECT row_number, description FROM statement_import_rows WHERE owner_id = $1 ORDER BY row_number",
      [a.titular],
    ),
  ).toEqual([
    { row_number: 2, description: null },
    { row_number: 3, description: "Farmácia sintética" },
    { row_number: 4, description: null },
    { row_number: 5, description: null },
  ]);

  // O segundo aparelho ouve que já foi, e nada muda.
  const quantos = (await diario()).length;
  expect((await reverter(lote)).corpo.receipt).toMatchObject({ result: "applied", version: 2 });
  expect((await extrato()).lancamentos).toHaveLength(3);
  expect(await diario()).toHaveLength(quantos);

  // Importar de novo traz o que saiu, com identificadores novos; o que ficou continua conhecido.
  ambiente.relogio.avancar(1_000);
  const deNovo = await importar(
    emCsv(conta, arquivo, [
      { line: 4, action: "vincular", target_id: energia, target_version: 3 },
      { line: 5, action: "vincular", target_id: jaLancado, target_version: 1 },
    ]),
  );
  expect(deNovo.corpo.receipt.result).toBe("applied");
  const final = (await extrato()).lancamentos;
  expect(final).toHaveLength(5);
  expect(final.filter(({ id }) => id === papelaria.id)).toEqual([]);
  expect((await importacoes(conta))?.lotes[0]).toMatchObject({ gravados: 1, conhecidos: 1 });
});

it("texto de fórmula entra como texto", async () => {
  const conta = await contaBancaria(a);
  const feito = await importar(emCsv(conta, csv("16/03/2026;=SOMA(A1:A2);-1,00")));
  expect(feito.corpo.receipt.result).toBe("applied");
  expect((await extrato()).lancamentos).toMatchObject([{ descricao: "=SOMA(A1:A2)" }]);
});

it("uma conta não importa, não lê e não reverte o que é da outra", async () => {
  const conta = await contaBancaria(a);
  const lote = ambiente.novoId();
  const deB = await importar(emCsv(conta, csv(PAPELARIA)), b);
  expect(deB.corpo.receipt).toMatchObject({ code: "conta_indisponivel" });
  expect((await importar(emCsv(conta, csv(PAPELARIA), [], lote))).corpo.receipt.result).toBe(
    "applied",
  );
  expect((await b.consulta("importacoesDeExtrato", { id: conta })).status).toBe(404);
  expect((await reverter(lote, 1, b)).corpo.receipt).toMatchObject({ code: "nao_encontrado" });
  expect((await extrato(b)).lancamentos).toEqual([]);
  expect((await extrato()).lancamentos).toHaveLength(1);
});

it("com os valores ocultos não se importa, e a consulta não traz número", async () => {
  const conta = await contaBancaria(a);
  const lote = ambiente.novoId();
  expect((await importar(emCsv(conta, csv(PAPELARIA), [], lote))).corpo.receipt.result).toBe(
    "applied",
  );
  const [lancado] = (await extrato()).lancamentos;
  if (!lancado) throw new Error("Lançamento sintético ausente.");
  await a.comando("editarLancamento", {
    entity_id: lancado.id,
    observed_version: 1,
    changes: { description: { seen: lancado.descricao, next: "Fica" } },
  });
  expect((await reverter(lote)).corpo.receipt.result).toBe("applied");
  const ocultar = await a.comando("mudarValoresOcultos", {
    entity_id: a.titular,
    observed_version: 1,
    changes: { hidden: { seen: false, next: true } },
  });
  expect(ocultar.corpo.receipt.result).toBe("applied");
  expect((await importar(emCsv(conta, csv(PAPELARIA)))).corpo.receipt).toMatchObject({
    code: "valores_ocultos",
  });
  expect((await importacoes(conta))?.lotes[0]?.mantidos).toMatchObject([{ centavos: null }]);
});

it("o arquivo, a descrição e o valor não vão para diagnóstico nem recibo", async () => {
  const conta = await contaBancaria(a);
  const feito = await importar(emCsv(conta, csv(PAPELARIA)));
  const ditos = JSON.stringify([feito.corpo, ambiente.diagnosticos]);
  expect(ditos).not.toContain("Papelaria");
  expect(ditos).not.toContain(csv(PAPELARIA));
});

it("o mesmo mês em CSV e em OFX não duplica, e a identidade do banco fica na conta", async () => {
  const conta = await contaBancaria(a);
  expect((await importar(emCsv(conta, csv(PAPELARIA)))).corpo.receipt.result).toBe("applied");
  const outro = await importar(emOfx(conta, ofx([["f1", "-32.00", "Papelaria sintética"]])));
  expect(outro.corpo.receipt).toMatchObject({ code: "extrato_ja_importado" });
  expect((await extrato()).lancamentos).toHaveLength(1);

  const novo = await importar(emOfx(conta, ofx([["f2", "-7.00", "Café"]])));
  expect(novo.corpo.receipt.result).toBe("applied");
  expect(
    await ambiente.comoAdmin(
      "SELECT ofx_bank_id, ofx_branch_id, ofx_account_id FROM statement_import_maps WHERE owner_id = $1",
      [a.titular],
    ),
  ).toEqual([{ ofx_bank_id: "001", ofx_branch_id: "1234", ofx_account_id: "0007" }]);
});

it("identidade do OFX repetida com outro valor fica com os dois, e igual não repete", async () => {
  const conta = await contaBancaria(a);
  const primeiro = ofx([["x", "-10.00", "Assinatura"]]);
  expect((await importar(emOfx(conta, primeiro))).corpo.receipt.result).toBe("applied");
  // Mesmo FITID, mesmo dia e valor, com o texto que o banco mudou: é a mesma transação.
  const renomeado = await importar(emOfx(conta, ofx([["x", "-10.00", "ASSINATURA MENSAL"]])));
  expect(renomeado.corpo.receipt).toMatchObject({ code: "extrato_ja_importado" });
  const outroValor = await importar(emOfx(conta, ofx([["x", "-20.00", "Assinatura"]])));
  expect(outroValor.corpo.receipt.result).toBe("applied");
  expect((await extrato()).lancamentos.map(({ valor }) => valor).sort()).toEqual([1_000, 2_000]);
});

it("OFX em outra moeda é recusado, sem gravar", async () => {
  const conta = await contaBancaria(a);
  const feito = await importar(emOfx(conta, ofx([["u", "-1.00", "Compra"]], "USD")));
  expect(feito.corpo.receipt).toMatchObject({ result: "rejected", code: "moeda_ofx_invalida" });
  expect(await lotesGravados()).toEqual([]);
});

it("CSV e depois OFX com outro texto: o gasto não entra duas vezes", async () => {
  const conta = await contaBancaria(a);
  const primeiro = csv("16/03/2026;COMPRA CARTAO 0007;-32,00");
  expect((await importar(emCsv(conta, primeiro))).corpo.receipt.result).toBe("applied");
  const [lancado] = (await extrato()).lancamentos;
  if (!lancado) throw new Error("Lançamento sintético ausente.");

  const arquivo = ofx([["f1", "-32.00", "Papelaria sintética"]]);
  const semDecidir = await importar(emOfx(conta, arquivo));
  expect(semDecidir.corpo.receipt).toMatchObject({ code: "vinculo_sem_decisao" });
  const feito = await importar(emOfx(conta, arquivo, [vincular(1, lancado.id)]));
  expect(feito.corpo.receipt.result).toBe("applied");
  expect((await extrato()).lancamentos).toHaveLength(1);
  // Os dois arquivos, de novo, não perguntam nada.
  for (const repetido of [emCsv(conta, primeiro), emOfx(conta, arquivo)])
    expect((await importar(repetido)).corpo.receipt).toMatchObject({
      code: "extrato_ja_importado",
    });
});

it("a transferência lançada à mão é oferecida na conta de origem e na de destino", async () => {
  const origem = await contaBancaria(a);
  const destino = await contaBancaria(a);
  const transferencia = ambiente.novoId();
  const feita = await a.comando("criarLancamento", {
    entity_id: transferencia,
    changes: campos({
      kind: "transferencia",
      amount_cents: 5_000,
      occurred_on: "2026-03-16",
      description: "Para a reserva",
      category: null,
      account_id: origem,
      destination_id: destino,
    }),
  });
  expect(feita.corpo.receipt.result).toBe("applied");

  for (const [conta, linha] of [
    [origem, "16/03/2026;TED ENVIADA;-50,00"],
    [destino, "16/03/2026;TED RECEBIDA;50,00"],
  ] as const) {
    expect((await importar(emCsv(conta, csv(linha)))).corpo.receipt).toMatchObject({
      code: "vinculo_sem_decisao",
    });
    const vinculada = await importar(emCsv(conta, csv(linha), [vincular(2, transferencia)]));
    expect(vinculada.corpo.receipt.result).toBe("applied");
  }
  expect(await lancadosNoBanco()).toEqual([{ id: transferencia, account_id: origem, version: 1 }]);
});

it("conta já paga sem conta bancária recebe a do extrato, e a reversão a retira", async () => {
  const conta = await contaBancaria(a);
  const energia = await contaAPagar();
  const paga = await a.comando("pagarConta", {
    entity_id: energia,
    observed_version: 1,
    changes: {
      paid_on: { seen: null, next: "2026-03-16" },
      amount_cents: { seen: 11_990, next: 11_990 },
    },
  });
  expect(paga.corpo.receipt.result).toBe("applied");
  const [baixa] = await lancadosNoBanco();
  if (!baixa) throw new Error("Lançamento sintético ausente.");
  expect(baixa.account_id).toBeNull();

  const arquivo = csv("16/03/2026;DEB ENERGIA;-119,90");
  expect((await importar(emCsv(conta, arquivo))).corpo.receipt).toMatchObject({
    code: "vinculo_sem_decisao",
  });
  const lote = ambiente.novoId();
  const feito = await importar(emCsv(conta, arquivo, [vincular(2, baixa.id)], lote));
  expect(feito.corpo.receipt.result).toBe("applied");
  expect(await lancadosNoBanco()).toEqual([{ id: baixa.id, account_id: conta, version: 2 }]);
  expect((await extrato()).saldo).toBe(-11_990);

  expect((await reverter(lote)).corpo.receipt.result).toBe("applied");
  expect(await lancadosNoBanco()).toEqual([{ id: baixa.id, account_id: null, version: 3 }]);
  expect(await baixasValendo(energia)).toHaveLength(1);
  // A conta a pagar acompanha as duas mudanças do lançamento dela.
  expect(await diario()).toEqual(
    expect.arrayContaining([
      { entity_type: "contaapagar", entity_id: energia, entity_version: 3 },
      { entity_type: "contaapagar", entity_id: energia, entity_version: 4 },
    ]),
  );
});

it("a prévia diz de onde vem cada opção de vínculo", async () => {
  const conta = await contaBancaria(a);
  const destino = await contaBancaria(a);
  const aberta = await contaAPagar();
  const paga = await contaAPagar(7_000);
  const baixa = await a.comando("pagarConta", {
    entity_id: paga,
    observed_version: 1,
    changes: {
      paid_on: { seen: null, next: "2026-03-16" },
      amount_cents: { seen: 7_000, next: 7_000 },
    },
  });
  expect(baixa.corpo.receipt.result).toBe("applied");
  await lancamentoManual(conta, 5_000, "Mercado anotado");
  const transferencia = await a.comando("criarLancamento", {
    entity_id: ambiente.novoId(),
    changes: campos({
      kind: "transferencia",
      amount_cents: 4_000,
      occurred_on: "2026-03-16",
      description: "Para a reserva",
      category: null,
      account_id: conta,
      destination_id: destino,
    }),
  });
  expect(transferencia.corpo.receipt.result).toBe("applied");
  const anterior = await importar(emCsv(conta, csv("16/03/2026;COMPRA 0007;-32,00")));
  expect(anterior.corpo.receipt.result).toBe("applied");

  const linhas = ["-119,90", "-70,00", "-50,00", "-40,00", "-32,00"].map(
    (valor, n) => `16/03/2026;Linha ${n};${valor}`,
  );
  const lida = await previa(conta, { format: "csv", content: csv(...linhas), mapping: MAPA });
  expect(
    lida.linhas.map((linha) =>
      "possiveis" in linha
        ? linha.possiveis.map((o) => [o.origin, o.description, o.account_id, o.id === aberta])
        : [],
    ),
  ).toEqual([
    [["conta_em_aberto", "Energia sintética", null, true]],
    [["conta_paga", "Energia sintética", null, false]],
    [["lancamento", "Mercado anotado", conta, false]],
    [["transferencia", "Para a reserva", conta, false]],
    [["importado", "COMPRA 0007", conta, false]],
  ]);
});

it("duas compras iguais por dia, numa semana: cada linha mostra primeiro as do próprio dia", async () => {
  const conta = await contaBancaria(a);
  const dias = ["09", "10", "11", "12", "13", "14", "15"].flatMap((dia) => [dia, dia]);
  const doCsv = csv(...dias.map((dia) => `${dia}/03/2026;CARTAO 0007;-5,00`));
  expect((await importar(emCsv(conta, doCsv))).corpo.receipt.result).toBe("applied");

  const doOfx = ofx(dias.map((dia, n) => [`c${n}`, "-5.00", "Café", `202603${dia}`]));
  const lida = await previa(conta, { format: "ofx", content: doOfx });
  expect(lida.linhas).toHaveLength(14);
  for (const linha of lida.linhas) {
    if (linha.situacao === "erro") throw new Error("Linha sintética com erro.");
    expect(linha.possiveis.slice(0, 2).map(({ dia }) => dia)).toEqual([linha.dia, linha.dia]);
  }
});

it("oito compras iguais no mesmo dia: toda linha mostra as oito", async () => {
  const conta = await contaBancaria(a);
  const oito = Array.from({ length: 8 }, (_, n) => n);
  const doCsv = csv(...oito.map(() => "16/03/2026;CARTAO 0007;-5,00"));
  expect((await importar(emCsv(conta, doCsv))).corpo.receipt.result).toBe("applied");

  const doOfx = ofx(oito.map((n) => [`o${n}`, "-5.00", "Café"]));
  const lida = await previa(conta, { format: "ofx", content: doOfx });
  expect(lida.linhas.map((linha) => ("possiveis" in linha ? linha.possiveis.length : 0))).toEqual(
    oito.map(() => 8),
  );
});

/** Três extratos, cada um com um texto: o primeiro cria o lançamento, os outros se vinculam. */
async function tresExtratos(conta: string) {
  const lotes = [ambiente.novoId(), ambiente.novoId(), ambiente.novoId()] as const;
  const primeiro = csv("16/03/2026;COMPRA A;-32,00");
  expect((await importar(emCsv(conta, primeiro, [], lotes[0]))).corpo.receipt.result).toBe(
    "applied",
  );
  const [criado] = await lancadosNoBanco();
  if (!criado) throw new Error("Lançamento sintético ausente.");
  const segundo = ofx([["b", "-32.00", "Compra B"]]);
  const doSegundo = await importar(emOfx(conta, segundo, [vincular(1, criado.id)], lotes[1]));
  expect(doSegundo.corpo.receipt.result).toBe("applied");
  const terceiro = csv("16/03/2026;COMPRA C;-32,00");
  const doTerceiro = await importar(emCsv(conta, terceiro, [vincular(2, criado.id)], lotes[2]));
  expect(doTerceiro.corpo.receipt.result).toBe("applied");
  return lotes;
}

it.each(["123", "132", "213", "231", "312", "321"])(
  "três extratos no mesmo lançamento, revertidos na ordem %s: ele só sai com o último",
  async (ordem) => {
    const conta = await contaBancaria(a);
    const lotes = await tresExtratos(conta);
    for (const [passo, qual] of [...ordem].entries()) {
      const lote = lotes[Number(qual) - 1] as string;
      expect((await reverter(lote)).corpo.receipt.result).toBe("applied");
      expect(await lancadosNoBanco()).toHaveLength(passo < 2 ? 1 : 0);
    }
    expect((await extrato()).saldo).toBe(0);
    expect((await importacoes(conta))?.lotes.map(({ mantidos }) => mantidos)).toEqual([[], [], []]);
  },
);

it.each(["entre as importações", "entre as reversões"])(
  "o lançamento editado %s fica, e o extrato que o criou diz que foi alterado",
  async (quando) => {
    const conta = await contaBancaria(a);
    const lotes = [ambiente.novoId(), ambiente.novoId()] as const;
    const primeiro = csv("16/03/2026;COMPRA A;-32,00");
    expect((await importar(emCsv(conta, primeiro, [], lotes[0]))).corpo.receipt.result).toBe(
      "applied",
    );
    const [criado] = await lancadosNoBanco();
    if (!criado) throw new Error("Lançamento sintético ausente.");
    const editar = async () => {
      const feito = await a.comando("editarLancamento", {
        entity_id: criado.id,
        observed_version: 1,
        changes: { description: { seen: "COMPRA A", next: "Mudado por mim" } },
      });
      expect(feito.corpo.receipt.result).toBe("applied");
    };
    const antes = quando === "entre as importações";
    if (antes) await editar();
    const segundo = ofx([["b", "-32.00", "Compra B"]]);
    const ligacao = [vincular(1, criado.id, antes ? 2 : 1)];
    const doSegundo = await importar(emOfx(conta, segundo, ligacao, lotes[1]));
    expect(doSegundo.corpo.receipt.result).toBe("applied");

    expect((await reverter(lotes[0])).corpo.receipt.result).toBe("applied");
    if (!antes) await editar();
    expect((await reverter(lotes[1])).corpo.receipt.result).toBe("applied");

    expect((await extrato()).lancamentos).toMatchObject([{ descricao: "Mudado por mim" }]);
    expect((await extrato()).saldo).toBe(-3_200);
    const doPrimeiro = (await importacoes(conta))?.lotes.find(({ id }) => id === lotes[0]);
    expect(doPrimeiro?.mantidos).toMatchObject([{ linha: 2, motivo: "alterado" }]);
  },
);

it("gasto lançado à mão sem conta bancária é oferecido, recebe a do extrato e a devolve", async () => {
  const conta = await contaBancaria(a);
  const solto = ambiente.novoId();
  const feito = await a.comando("criarLancamento", {
    entity_id: solto,
    changes: campos({
      kind: "saida",
      amount_cents: 2_500,
      occurred_on: "2026-03-16",
      description: "Feira",
      category: null,
      account_id: null,
      destination_id: null,
    }),
  });
  expect(feito.corpo.receipt.result).toBe("applied");

  const arquivo = csv("16/03/2026;FEIRA LIVRE;-25,00");
  expect((await importar(emCsv(conta, arquivo))).corpo.receipt).toMatchObject({
    code: "vinculo_sem_decisao",
  });
  const lote = ambiente.novoId();
  const vinculada = await importar(emCsv(conta, arquivo, [vincular(2, solto)], lote));
  expect(vinculada.corpo.receipt.result).toBe("applied");
  expect(await lancadosNoBanco()).toEqual([{ id: solto, account_id: conta, version: 2 }]);
  expect((await reverter(lote)).corpo.receipt.result).toBe("applied");
  expect(await lancadosNoBanco()).toEqual([{ id: solto, account_id: null, version: 3 }]);
});

it.each([
  ["na ordem de entrada", [0, 1]],
  ["na ordem contrária", [1, 0]],
])("revertidos os dois extratos %s, nada sobra e o saldo volta", async (_nome, ordem) => {
  const conta = await contaBancaria(a);
  const aberta = await contaAPagar();
  const jaPaga = await contaAPagar(7_000);
  const paga = await a.comando("pagarConta", {
    entity_id: jaPaga,
    observed_version: 1,
    changes: {
      paid_on: { seen: null, next: "2026-03-16" },
      amount_cents: { seen: 7_000, next: 7_000 },
    },
  });
  expect(paga.corpo.receipt.result).toBe("applied");
  const [semBanco] = await lancadosNoBanco();
  if (!semBanco) throw new Error("Lançamento sintético ausente.");
  expect((await extrato()).saldo).toBe(0);

  // O CSV cria uma linha, paga a conta em aberto e dá a conta bancária à já paga.
  const lotes = [ambiente.novoId(), ambiente.novoId()];
  const doCsv = csv(PAPELARIA, "16/03/2026;DEB ENERGIA;-119,90", "16/03/2026;DEB AGUA;-70,00");
  const escolhas = [vincular(3, aberta), vincular(4, semBanco.id)];
  const primeiro = await importar(emCsv(conta, doCsv, escolhas, lotes[0]));
  expect(primeiro.corpo.receipt.result).toBe("applied");
  // O OFX, com outro texto, só se vincula às três.
  const lancados = (await extrato()).lancamentos;
  const doOfx = ofx([
    ["a", "-32.00", "Loja"],
    ["b", "-119.90", "Luz"],
    ["c", "-70.00", "Saneamento"],
  ]);
  const ligacoes = [3_200, 11_990, 7_000].map((valor, n) => {
    const alvo = lancados.find((linha) => linha.valor === valor);
    if (!alvo) throw new Error("Lançamento sintético ausente.");
    return vincular(n + 1, alvo.id, alvo.version);
  });
  const segundo = await importar(emOfx(conta, doOfx, ligacoes, lotes[1]));
  expect(segundo.corpo.receipt.result).toBe("applied");
  expect((await extrato()).saldo).toBe(-22_190);

  for (const qual of ordem)
    expect((await reverter(lotes[qual] as string)).corpo.receipt.result).toBe("applied");
  expect((await extrato()).saldo).toBe(0);
  expect(await lancadosNoBanco()).toEqual([{ id: semBanco.id, account_id: null, version: 3 }]);
  expect(await baixasValendo(aberta)).toEqual([]);
  expect(await baixasValendo(jaPaga)).toHaveLength(1);
  expect((await importacoes(conta))?.lotes.map(({ mantidos }) => mantidos)).toEqual([[], []]);
});

it("compra igual com outro FITID, sozinha no arquivo, pode ser criada", async () => {
  const conta = await contaBancaria(a);
  const primeira = await importar(emOfx(conta, ofx([["a", "-5.00", "Café"]])));
  expect(primeira.corpo.receipt.result).toBe("applied");
  const arquivo = ofx([["b", "-5.00", "Café"]]);
  expect((await importar(emOfx(conta, arquivo))).corpo.receipt).toMatchObject({
    code: "vinculo_sem_decisao",
  });
  const criada = await importar(emOfx(conta, arquivo, [{ line: 1, action: "criar" }]));
  expect(criada.corpo.receipt.result).toBe("applied");
  expect((await extrato()).saldo).toBe(-1_000);
});

it("revertida a importação na conta errada, o arquivo certo não fica divergente", async () => {
  const conta = await contaBancaria(a);
  const lote = ambiente.novoId();
  const errado = ofx([["e1", "-9.00", "De outra conta"]], "BRL", "9999");
  expect((await importar(emOfx(conta, errado, [], lote))).corpo.receipt.result).toBe("applied");
  expect((await reverter(lote)).corpo.receipt.result).toBe("applied");
  expect(await identidadeNaConta(conta)).toEqual([{ ofx_bank_id: null, ofx_account_id: null }]);

  const certo = await importar(emOfx(conta, ofx([["c1", "-4.00", "Desta conta"]])));
  expect(certo.corpo.receipt.result).toBe("applied");
  expect(await identidadeNaConta(conta)).toEqual([{ ofx_bank_id: "001", ofx_account_id: "0007" }]);
});

it("só a importação de extrato, anunciada no cabeçalho, passa do limite antigo", async () => {
  const conta = await contaBancaria(a);
  // Uma coluna que o mapa não usa enche o arquivo até passar de todos os outros limites.
  const grande = a.envelope(
    "importarExtrato",
    emCsv(conta, csv(`${PAPELARIA};${"x".repeat(1_200_000)}`)),
  );
  const mandar = (anuncio?: string) =>
    ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: {
          ...a.cabecalhos,
          origin: ORIGEM,
          "content-type": "application/json",
          ...(anuncio && { "x-app-command": anuncio }),
        },
        body: JSON.stringify(grande),
      }),
    );
  expect((await mandar()).status).toBe(400);
  expect((await mandar("criarContaBancaria")).status).toBe(400);
  expect((await extrato()).lancamentos).toEqual([]);
  expect((await mandar("importarExtrato")).status).toBe(200);
  expect((await extrato()).lancamentos).toHaveLength(1);
});

/**
 * A medida que decide o teto do lote: 5.000 linhas, com outro comando da mesma pessoa chegando
 * enquanto o contador está preso. Ele espera até 5 s pela trava e falha com 503.
 */
async function medirCincoMil(conta: string) {
  const linhas = Array.from({ length: 5_000 }, (_, n) => `16/03/2026;Compra sintética ${n};-1,00`);
  const lote = ambiente.novoId();
  const pedido = a.envelope("importarExtrato", emCsv(conta, csv(...linhas), [], lote));
  const inicio = performance.now();
  const importando = a.enviar(pedido);
  await new Promise((resolver) => setTimeout(resolver, 200));
  const outroDesde = performance.now();
  const outro = a.comando("criarContaBancaria", {
    entity_id: ambiente.novoId(),
    changes: campos({ name: "Outra", kind: "corrente", initial_cents: 0 }),
  });
  const [feito, paralelo] = await Promise.all([importando, outro]);
  const confirmarMs = Math.round(performance.now() - inicio);
  const outroEsperouMs = Math.round(performance.now() - outroDesde);
  expect(feito.corpo.receipt.result).toBe("applied");
  expect(paralelo.corpo.receipt?.result).toBe("applied");

  const voltar = performance.now();
  expect((await reverter(lote)).corpo.receipt.result).toBe("applied");
  return {
    confirmarMs,
    reverterMs: Math.round(performance.now() - voltar),
    outroEsperouMs,
    pedidoBytes: JSON.stringify(pedido).length,
    reciboBytes: JSON.stringify(feito.corpo).length,
  };
}

it("5.000 linhas cabem numa transação, com a conta vazia e com 5.000 anteriores", async () => {
  const conta = await contaBancaria(a);
  const vazia = await medirCincoMil(conta);
  const antigas = Array.from({ length: 5_000 }, (_, n) => `16/03/2026;Antiga ${n};-2,00`);
  expect((await importar(emCsv(conta, csv(...antigas)))).corpo.receipt.result).toBe("applied");
  ambiente.relogio.avancar(1_000);
  const comAnteriores = await medirCincoMil(conta);
  // Uma linha só, direto na saída: é o que o relatório da bateria recolhe.
  process.stdout.write(
    `${JSON.stringify({ medida: "mc20", linhas: 5_000, vazia, com5000Anteriores: comAnteriores })}\n`,
  );
  expect((await extrato()).lancamentos).toHaveLength(5_000);
}, 180_000);

/** Cada baixa grava o pagamento e o lançamento dela: é o que mais custa por linha. */
it("300 contas em aberto baixadas num lote não derrubam o outro comando da pessoa", async () => {
  const conta = await contaBancaria(a);
  const abertas = await ambiente.comoAdmin<{ id: string; amount_cents: number }>(
    `INSERT INTO bills (owner_id, id, name, amount_cents, due_on, created_at, changed_at, changed_channel)
       SELECT $1, uuidv7(), 'Conta sintética ' || n, 100 + n, '2026-03-16', now(), now(), 'web'
         FROM generate_series(1, 300) AS n
     RETURNING id, amount_cents`,
    [a.titular],
  );
  const arquivo = csv(
    ...abertas.map(
      ({ amount_cents }, n) =>
        `16/03/2026;Debito ${n};-${(amount_cents / 100).toFixed(2).replace(".", ",")}`,
    ),
  );
  // A linha 2 é a primeira de dados.
  const escolhas = abertas.map(({ id }, n) => vincular(n + 2, id));
  const lote = ambiente.novoId();
  const inicio = performance.now();
  const importando = importar(emCsv(conta, arquivo, escolhas, lote));
  await new Promise((resolver) => setTimeout(resolver, 200));
  const outroDesde = performance.now();
  const outro = a.comando("criarContaBancaria", {
    entity_id: ambiente.novoId(),
    changes: campos({ name: "Outra", kind: "corrente", initial_cents: 0 }),
  });
  const [feito, paralelo] = await Promise.all([importando, outro]);
  const confirmarMs = Math.round(performance.now() - inicio);
  const outroEsperouMs = Math.round(performance.now() - outroDesde);
  expect(feito.corpo.receipt.result).toBe("applied");
  expect(paralelo.corpo.receipt?.result).toBe("applied");
  expect((await importacoes(conta))?.lotes).toMatchObject([{ baixas: 300 }]);

  const voltar = performance.now();
  expect((await reverter(lote)).corpo.receipt.result).toBe("applied");
  const reverterMs = Math.round(performance.now() - voltar);
  process.stdout.write(
    `${JSON.stringify({ medida: "mc20-baixas", baixas: 300, confirmarMs, reverterMs, outroEsperouMs })}\n`,
  );
  expect(confirmarMs).toBeLessThan(5_000);
}, 60_000);
