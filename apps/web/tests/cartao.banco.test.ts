/** Cartão, parcelas e fatura pela API, com o relógio controlado (MC19-03). */
import {
  respostaDasFaturas,
  respostaDoExtrato,
  respostaDosCartoes,
  respostaDosGastos,
} from "@app/financas/contrato";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;
let comeco: number;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
// Cada teste parte de 16/03/2026, 11h em São Paulo.
beforeEach(async () => {
  comeco = Date.parse(ambiente.relogio.agora());
  a = await ambiente.pessoa();
});
afterEach(() => ambiente.relogio.avancar(comeco - Date.parse(ambiente.relogio.agora())));
afterAll(() => ambiente?.fechar());

const em = (dia: string) =>
  ambiente.relogio.avancar(Date.parse(`${dia}T14:00:00Z`) - Date.parse(ambiente.relogio.agora()));
const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(campos)
      .filter(([, next]) => next !== undefined)
      .map(([campo, next]) => [campo, { next }]),
  );

async function aplicar(comando: string, dados: Record<string, unknown>) {
  const resposta = await a.comando(comando, dados);
  expect(resposta.corpo.receipt, comando).toMatchObject({ result: "applied" });
}
async function criar(comando: string, campos: Record<string, unknown>) {
  const id = ambiente.novoId();
  await aplicar(comando, { entity_id: id, changes: novos(campos) });
  return id;
}

/** Fecha no dia 25 e vence no dia 5. */
const cartao = () => criar("criarCartao", { name: "Azul", closing_day: 25, due_day: 5 });
const comprar = (card_id: string, amount_cents: number, campos: Record<string, unknown> = {}) =>
  criar("criarCompra", {
    card_id,
    description: "Compra",
    category: "outros",
    amount_cents,
    installments: 1,
    bought_on: "2026-03-10",
    ...campos,
  });
const lancar = (card_id: string, campos: Record<string, unknown>) =>
  criar("lancarNaFatura", { card_id, description: "Acerto", ...campos });

const faturas = async (id: string) =>
  respostaDasFaturas.parse((await a.consulta("faturasDoCartao", { id })).corpo.data);
async function fatura(id: string, mes: string) {
  const achada = (await faturas(id))?.faturas.find((f) => f.mes === mes);
  if (!achada) throw new Error(`Sem fatura de ${mes}.`);
  return achada;
}
const cartoes = async () => respostaDosCartoes.parse((await a.consulta("cartoes")).corpo.data);
const extrato = async (mes?: string) =>
  respostaDoExtrato.parse((await a.consulta("extratoDoMes", mes ? { mes } : {})).corpo.data);
const gastosDoMes = async () =>
  respostaDosGastos.parse((await a.consulta("gastosDoPeriodo")).corpo.data).gastos;
const porCategoria = async () =>
  Object.fromEntries(((await gastosDoMes())?.categorias ?? []).map((c) => [c.categoria, c.valor]));

async function pedido(card_id: string, valor: number, campos: Record<string, unknown> = {}) {
  return {
    card_id,
    amount_cents: valor,
    paid_on: new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(
      new Date(ambiente.relogio.agora()),
    ),
    account_id: null,
    ledger_id: null,
    open_cents: (await faturas(card_id))?.totalAberto,
    ...campos,
  };
}
const pagar = async (card_id: string, valor: number, campos: Record<string, unknown> = {}) =>
  criar("pagarFatura", await pedido(card_id, valor, campos));
const desfazer = (id: string) =>
  aplicar("desfazerPagamentoDeFatura", {
    entity_id: id,
    observed_version: 1,
    changes: { undone: { seen: false, next: true } },
  });

async function recusa(comando: string, dados: Record<string, unknown>) {
  const { receipt } = (await a.comando(comando, dados)).corpo;
  expect(receipt.result, comando).toBe("rejected");
  return receipt.code as string;
}

const somaDasPartes = async (pagamento: string) =>
  Number(
    (
      await ambiente.comoAdmin<{ soma: string }>(
        "SELECT sum(amount_cents) AS soma FROM card_payment_parts WHERE payment_id = $1",
        [pagamento],
      )
    )[0]?.soma,
  );

describe("compra e fatura", () => {
  it("R$ 900 em três parcelas entram nas faturas de abril, maio e junho", async () => {
    const id = await cartao();
    await comprar(id, 90_000, { installments: 3 });
    const lidas = (await faturas(id))?.faturas;
    expect(lidas?.map((f) => [f.mes, f.fecha, f.vence, f.total, f.situacao])).toEqual([
      ["2026-04", "2026-03-25", "2026-04-05", 30_000, "aberta"],
      ["2026-05", "2026-04-25", "2026-05-05", 30_000, "aberta"],
      ["2026-06", "2026-05-25", "2026-06-05", 30_000, "aberta"],
    ]);
    // Comprar não é gastar, e nada muda na conta.
    expect((await gastosDoMes())?.total).toBe(0);
    expect((await extrato()).lancamentos).toEqual([]);
  });

  it("R$ 100 em três soma exatamente R$ 100, com a sobra na primeira", async () => {
    const id = await cartao();
    await comprar(id, 10_000, { installments: 3 });
    expect((await faturas(id))?.faturas.map((f) => f.total)).toEqual([3_334, 3_333, 3_333]);
  });

  it("fechando no dia 25, o dia 24 cai em abril e o 25 em maio", async () => {
    const id = await cartao();
    await comprar(id, 100, { bought_on: "2026-03-24" });
    await comprar(id, 200, { bought_on: "2026-03-25" });
    expect((await faturas(id))?.faturas.map((f) => [f.mes, f.total])).toEqual([
      ["2026-04", 100],
      ["2026-05", 200],
    ]);
  });

  it("mudar os dias do cartão não muda de fatura o que já foi lançado", async () => {
    const id = await cartao();
    await comprar(id, 100, { bought_on: "2026-02-10" });
    await comprar(id, 200);
    await aplicar("editarCartao", {
      entity_id: id,
      observed_version: 1,
      changes: { closing_day: { seen: 25, next: 20 }, due_day: { seen: 5, next: 28 } },
    });
    const lidas = (await faturas(id))?.faturas;
    // A de março já tinha fechado; a de abril, não.
    expect(lidas?.map((f) => [f.mes, f.fecha, f.vence])).toEqual([
      ["2026-03", "2026-02-25", "2026-03-05"],
      ["2026-04", "2026-04-20", "2026-04-28"],
    ]);
  });
});

describe("pagamento", () => {
  it("paga abril em maio: abril fica vencida até lá, e o gasto é de maio", async () => {
    const id = await cartao();
    await comprar(id, 90_000, { installments: 3 });
    em("2026-05-03");
    expect((await fatura(id, "2026-04")).situacao).toBe("vencida");
    const pago = await pagar(id, 30_000);
    expect(await fatura(id, "2026-04")).toMatchObject({ situacao: "paga", aberto: 0 });
    expect(await gastosDoMes()).toMatchObject({ total: 30_000, comparacao: { anterior: 0 } });
    // As outras parcelas continuam previstas, e a compra não conta de novo.
    expect((await faturas(id))?.totalAberto).toBe(60_000);
    expect((await extrato("2026-05")).lancamentos).toMatchObject([
      { id: pago, tipo: "saida", valor: 30_000, descricao: "Fatura Azul" },
    ]);
    expect((await extrato()).resultado).toBe(-30_000);
  });

  it("divide o parcial pelas categorias, e o resto continua em aberto", async () => {
    const id = await cartao();
    await comprar(id, 20_000, { category: "alimentacao" });
    await comprar(id, 10_000, { category: "educacao" });
    const primeiro = await pagar(id, 15_000);
    expect(await porCategoria()).toEqual({ alimentacao: 10_000, educacao: 5_000 });
    expect(await somaDasPartes(primeiro)).toBe(15_000);
    expect(await fatura(id, "2026-04")).toMatchObject({
      situacao: "parcial",
      total: 30_000,
      pago: 15_000,
      aberto: 15_000,
    });

    await comprar(id, 30_000, { category: "lazer", bought_on: "2026-03-26" });
    await lancar(id, {
      kind: "juros",
      category: "juros",
      amount_cents: 1_800,
      invoice_month: "2026-05",
    });
    em("2026-05-03");
    const segundo = await pagar(id, 46_800);
    expect(await somaDasPartes(segundo)).toBe(46_800);
    expect((await faturas(id))?.faturas.map((f) => f.situacao)).toEqual(["paga", "paga"]);
    expect(await porCategoria()).toEqual({
      lazer: 30_000,
      alimentacao: 10_000,
      educacao: 5_000,
      juros: 1_800,
    });
    expect((await gastosDoMes())?.total).toBe(46_800);
  });

  it("o estorno do que já foi pago vira crédito, e a categoria fica negativa no mês", async () => {
    const id = await cartao();
    await comprar(id, 8_000, { category: "alimentacao" });
    await pagar(id, 8_000);
    await comprar(id, 30_000, { category: "lazer", bought_on: "2026-03-26" });
    // Abril já está paga: o estorno vai para maio.
    await lancar(id, {
      kind: "estorno",
      category: "alimentacao",
      amount_cents: 8_000,
      invoice_month: "2026-04",
    });
    expect(await fatura(id, "2026-05")).toMatchObject({ total: 22_000, aberto: 22_000 });
    em("2026-04-03");
    await pagar(id, 22_000);
    expect(await porCategoria()).toEqual({ lazer: 30_000, alimentacao: -8_000 });
    expect((await gastosDoMes())?.total).toBe(22_000);
  });

  it("o crédito maior que a fatura a zera e passa o resto adiante", async () => {
    const id = await cartao();
    await comprar(id, 8_000, { category: "alimentacao" });
    await pagar(id, 8_000);
    await comprar(id, 5_000, { category: "educacao", bought_on: "2026-03-26" });
    await comprar(id, 10_000, { category: "lazer", bought_on: "2026-04-26" });
    await lancar(id, {
      kind: "estorno",
      category: "alimentacao",
      amount_cents: 8_000,
      invoice_month: "2026-05",
    });
    expect(await fatura(id, "2026-05")).toMatchObject({ aberto: 0, credito: 3_000 });
    expect(await fatura(id, "2026-06")).toMatchObject({ aberto: 7_000 });

    // Conta como paga no vencimento, e só então as categorias entram no mês.
    em("2026-05-05");
    expect((await fatura(id, "2026-05")).situacao).toBe("paga");
    expect(await porCategoria()).toEqual({ educacao: 5_000, alimentacao: -5_000 });
    expect((await gastosDoMes())?.total).toBe(0);
    const { lancamentos } = (await a.consulta("gastosDoDia", { dia: "2026-05-05" })).corpo.data;
    expect(lancamentos).toMatchObject([
      { descricao: "Crédito na fatura de Azul", valor: 5_000 },
      { descricao: "Crédito na fatura de Azul", valor: -5_000 },
    ]);
  });

  it("enviar de novo com a resposta perdida não paga duas vezes", async () => {
    const id = await cartao();
    await comprar(id, 30_000);
    const dados = await pedido(id, 10_000);
    const envelope = a.envelope("pagarFatura", {
      entity_id: ambiente.novoId(),
      changes: novos(dados),
    });
    const primeiro = await a.enviar(envelope);
    const repetido = await a.enviar(envelope);
    expect(repetido.corpo.receipt).toEqual(primeiro.corpo.receipt);
    // A mesma janela com outra operação também é a mesma baixa.
    expect(await recusa("pagarFatura", { ...envelope, operation_id: ambiente.novoId() })).toBe(
      "invalido",
    );
    // Outra janela, aberta antes, traz o total que já mudou.
    expect(
      await recusa("pagarFatura", { entity_id: ambiente.novoId(), changes: novos(dados) }),
    ).toBe("fatura_mudou");
    expect((await extrato()).lancamentos).toHaveLength(1);
    expect((await faturas(id))?.totalAberto).toBe(20_000);
  });

  it("recusa passar do aberto e pagar no futuro", async () => {
    const id = await cartao();
    await comprar(id, 30_000);
    const tentar = async (campos: Record<string, unknown>) =>
      recusa("pagarFatura", {
        entity_id: ambiente.novoId(),
        changes: novos(await pedido(id, 10_000, campos)),
      });
    expect(await tentar({ amount_cents: 30_001 })).toBe("pagamento_acima");
    expect(await tentar({ paid_on: "2026-03-17" })).toBe("pagamento_no_futuro");
  });

  it("desfazer devolve a fatura e tira o lançamento e o gasto", async () => {
    const id = await cartao();
    await comprar(id, 30_000);
    const pago = await pagar(id, 30_000);
    await desfazer(pago);
    expect(await fatura(id, "2026-04")).toMatchObject({ aberto: 30_000, pago: 0, pagamentos: [] });
    expect((await extrato()).lancamentos).toEqual([]);
    expect((await gastosDoMes())?.total).toBe(0);
    // O lançamento que o pagamento criou não volta sozinho.
    expect(
      await recusa("restaurarLancamento", {
        entity_id: pago,
        observed_version: 2,
        changes: { deleted: { seen: true, next: false } },
      }),
    ).toBe("nao_encontrado");
  });

  it("liga a um lançamento que já existe, sem criar outro, e o protege", async () => {
    const id = await cartao();
    await comprar(id, 30_000, { category: "lazer" });
    const lancamento = await criar("criarLancamento", {
      kind: "saida",
      amount_cents: 30_000,
      occurred_on: "2026-03-16",
      description: "Débito do banco",
      category: null,
      account_id: null,
      destination_id: null,
    });
    expect((await faturas(id))?.lancamentos).toMatchObject([{ id: lancamento }]);
    const pago = await pagar(id, 30_000, { ledger_id: lancamento });
    expect((await extrato()).lancamentos).toHaveLength(1);
    expect((await faturas(id))?.lancamentos).toEqual([]);
    expect(await porCategoria()).toEqual({ lazer: 30_000 });
    expect(
      await recusa("editarLancamento", {
        entity_id: lancamento,
        observed_version: 1,
        changes: { amount_cents: { seen: 30_000, next: 100 } },
      }),
    ).toBe("lancamento_da_fatura");
    expect(
      await recusa("excluirLancamento", {
        entity_id: lancamento,
        observed_version: 1,
        changes: {},
      }),
    ).toBe("lancamento_da_fatura");

    // Desfazer só solta o lançamento, que volta a contar por si.
    await desfazer(pago);
    expect((await extrato()).lancamentos).toHaveLength(1);
    expect(await porCategoria()).toEqual({ null: 30_000 });
  });

  it("compra com parcela paga não se apaga; a sem pagamento sai e volta", async () => {
    const id = await cartao();
    const paga = await comprar(id, 30_000);
    await pagar(id, 30_000);
    const excluir = (entity_id: string) => ({ entity_id, observed_version: 1, changes: {} });
    expect(await recusa("excluirCompra", excluir(paga))).toBe("compra_ja_paga");

    const outra = await comprar(id, 5_000, { bought_on: "2026-03-26" });
    await aplicar("excluirCompra", excluir(outra));
    expect((await faturas(id))?.faturas.map((f) => f.mes)).toEqual(["2026-04"]);
    await aplicar("restaurarCompra", {
      entity_id: outra,
      observed_version: 2,
      changes: { deleted: { seen: true, next: false } },
    });
    expect((await fatura(id, "2026-05")).total).toBe(5_000);
  });
});

describe("resumo e privacidade", () => {
  it("o saldo após a fatura tira só o que falta da próxima", async () => {
    const id = await cartao();
    await comprar(id, 90_000, { installments: 3 });
    expect(await cartoes()).toMatchObject({ faltaPagar: 30_000, saldoApos: null });
    await criar("criarContaBancaria", {
      name: "Corrente",
      kind: "corrente",
      initial_cents: 100_000,
    });
    expect(await cartoes()).toMatchObject({
      faltaPagar: 30_000,
      saldoApos: 70_000,
      cartoes: [{ proxima: { mes: "2026-04", vence: "2026-04-05", aberto: 30_000 } }],
    });
  });

  it("com os valores ocultos, nada de número, e dá para pagar sem ver o total", async () => {
    const id = await cartao();
    await comprar(id, 30_000);
    await aplicar("mudarValoresOcultos", {
      entity_id: a.titular,
      observed_version: 1,
      changes: { hidden: { seen: false, next: true } },
    });
    expect(await cartoes()).toMatchObject({
      faltaPagar: null,
      saldoApos: null,
      cartoes: [{ nome: "Azul", proxima: null, credito: null }],
    });
    const lidas = await faturas(id);
    expect(lidas).toMatchObject({ totalAberto: null, lancamentos: [] });
    expect(JSON.stringify(lidas)).not.toContain("30000");
    const dados = await pedido(id, 30_000, { open_cents: undefined });
    const invalido = await a.comando("pagarFatura", {
      entity_id: ambiente.novoId(),
      changes: { ...novos(dados), open_cents: {} },
    });
    expect(invalido.status).toBe(400);
    expect(invalido.corpo.error).toMatchObject({ code: "invalido" });
    await pagar(id, 30_000, { open_cents: undefined });
    expect((await fatura(id, "2026-04")).situacao).toBe("paga");
  });
});

it("a limpeza apaga o desfeito e o excluído depois do prazo", async () => {
  const id = await cartao();
  const compra = await comprar(id, 30_000);
  await desfazer(await pagar(id, 30_000));
  await aplicar("excluirCompra", { entity_id: compra, observed_version: 1, changes: {} });
  em("2026-04-20");
  await criarExecutor({ ...ambiente.fontes, modulos: MODULOS }).limpar();
  for (const tabela of [
    "card_payment_parts",
    "card_payments",
    "card_items",
    "card_purchases",
    "ledger_entries",
  ]) {
    expect(
      await ambiente.comoAdmin(`SELECT 1 FROM ${tabela} WHERE owner_id = $1`, [a.titular]),
      tabela,
    ).toEqual([]);
  }
});
