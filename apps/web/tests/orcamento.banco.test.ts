/** O orçamento do mês e as metas pela API, com o relógio controlado (MC19-02). */
import { respostaDasMetas, respostaDoOrcamento } from "@app/financas/contrato";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
// O relógio de prova está em 16/03/2026, 11h em São Paulo.
beforeEach(async () => {
  a = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }]));

async function aplicar(comando: string, dados: Record<string, unknown>) {
  const resposta = await a.comando(comando, dados);
  expect(resposta.corpo.receipt, comando).toMatchObject({ result: "applied" });
}

async function criar(comando: string, campos: Record<string, unknown>) {
  const id = ambiente.novoId();
  await aplicar(comando, { entity_id: id, changes: novos(campos) });
  return id;
}

const gastar = (category: string | null, amount_cents: number) =>
  criar("criarLancamento", {
    kind: "saida",
    amount_cents,
    occurred_on: "2026-03-16",
    description: "Compra sintética",
    category,
    account_id: null,
    destination_id: null,
  });

const orcamento = async (mes = "2026-03") =>
  respostaDoOrcamento.parse((await a.consulta("orcamentoDoMes", { mes })).corpo.data).orcamento;
const metas = async () =>
  respostaDasMetas.parse((await a.consulta("metasDaConta")).corpo.data).metas;

const LIMITES = { moradia: 90_000, educacao: 60_000, alimentacao: 50_000 };

describe("o mês contra os limites", () => {
  it("R$ 1.280 gastos de R$ 2.000 são 64% e R$ 720 livres", async () => {
    await criar("criarOrcamento", { month: "2026-03", limits: LIMITES });
    await gastar("moradia", 60_000);
    await gastar("educacao", 48_000);
    await gastar("alimentacao", 20_000);
    const mes = await orcamento();
    expect(mes).toMatchObject({ limite: 200_000, gasto: 128_000, porcentagem: 64 });
  });

  it("passar do limite não impede o pagamento, e o excesso aparece", async () => {
    await criar("criarOrcamento", { month: "2026-03", limits: { moradia: 90_000 } });
    await gastar("moradia", 60_000);
    const conta = await criar("criarContaAPagar", {
      name: "Condomínio",
      amount_cents: 40_000,
      due_on: "2026-03-20",
      alert_time: null,
    });
    await aplicar("pagarConta", {
      entity_id: conta,
      observed_version: 1,
      changes: {
        paid_on: { seen: null, next: "2026-03-16" },
        account_id: { seen: null, next: null },
        category: { seen: null, next: "moradia" },
      },
    });
    const mes = await orcamento();
    expect(mes).toMatchObject({ gasto: 100_000, porcentagem: 112 });
    expect(mes?.linhas[0]).toEqual({
      categoria: "moradia",
      gasto: 100_000,
      limite: 90_000,
      porcentagem: 112,
    });
  });

  it("copiar março para abril grava um mês só, e mudar abril não altera março", async () => {
    await criar("criarOrcamento", { month: "2026-03", limits: LIMITES });
    const abril = await orcamento("2026-04");
    expect(abril).toMatchObject({ registro: null, anterior: LIMITES, porcentagem: null });
    const id = await criar("criarOrcamento", { month: "2026-04", limits: abril?.anterior });
    await aplicar("editarOrcamento", {
      entity_id: id,
      observed_version: 1,
      changes: { limits: { seen: LIMITES, next: { ...LIMITES, moradia: 120_000 } } },
    });
    expect((await orcamento("2026-04"))?.limites).toEqual({ ...LIMITES, moradia: 120_000 });
    expect((await orcamento("2026-03"))?.limites).toEqual(LIMITES);
  });

  it("o mês tem um orçamento só: o segundo é recusado e nada muda", async () => {
    await criar("criarOrcamento", { month: "2026-03", limits: LIMITES });
    const segundo = await a.comando("criarOrcamento", {
      entity_id: ambiente.novoId(),
      changes: novos({ month: "2026-03", limits: {} }),
    });
    expect(segundo.corpo.receipt).toMatchObject({
      result: "rejected",
      code: "orcamento_do_mes_ja_existe",
    });
    expect((await orcamento())?.limites).toEqual(LIMITES);
  });

  it("categoria sem limite entra no gasto e na porcentagem, sem barra própria", async () => {
    await criar("criarOrcamento", { month: "2026-03", limits: { moradia: 100_000 } });
    await gastar("moradia", 40_000);
    await gastar("lazer", 10_000);
    await gastar(null, 5_000);
    const mes = await orcamento();
    expect(mes).toMatchObject({ gasto: 55_000, porcentagem: 55 });
    expect(mes?.linhas.map((l) => [l.categoria, l.limite])).toEqual([
      ["moradia", 100_000],
      ["lazer", null],
      [null, null],
    ]);
  });
});

describe("metas", () => {
  it("aporte é registro: não vira gasto, lançamento nem muda saldo", async () => {
    await criar("criarContaBancaria", {
      name: "Corrente",
      kind: "corrente",
      initial_cents: 500_000,
    });
    await criar("criarOrcamento", { month: "2026-03", limits: LIMITES });
    const meta = await criar("criarMeta", {
      name: "Viagem",
      target_cents: 300_000,
      due_on: "2026-12-31",
    });
    await criar("registrarAporte", {
      goal_id: meta,
      amount_cents: 75_000,
      contributed_on: "2026-03-16",
    });
    expect(await metas()).toMatchObject([{ separado: 75_000, porcentagem: 25 }]);
    expect((await orcamento())?.gasto).toBe(0);
    expect((await a.consulta("extratoDoMes")).corpo.data).toMatchObject({
      saldo: 500_000,
      lancamentos: [],
    });
  });

  it("excluir e restaurar meta e aporte; aporte no futuro é recusado", async () => {
    const meta = await criar("criarMeta", {
      name: "Reserva",
      target_cents: 10_000,
      due_on: "2026-06-30",
    });
    const aporte = await criar("registrarAporte", {
      goal_id: meta,
      amount_cents: 4_000,
      contributed_on: "2026-03-10",
    });
    await aplicar("excluirAporte", { entity_id: aporte, observed_version: 1 });
    expect((await metas())[0]).toMatchObject({ separado: 0, aportes: [] });
    await aplicar("restaurarAporte", {
      entity_id: aporte,
      observed_version: 2,
      changes: { deleted: { seen: true, next: false } },
    });
    await aplicar("excluirMeta", { entity_id: meta, observed_version: 1 });
    expect(await metas()).toEqual([]);
    await aplicar("restaurarMeta", {
      entity_id: meta,
      observed_version: 2,
      changes: { deleted: { seen: true, next: false } },
    });
    expect((await metas())[0]).toMatchObject({ separado: 4_000, porcentagem: 40 });

    const futuro = await a.comando("registrarAporte", {
      entity_id: ambiente.novoId(),
      changes: novos({ goal_id: meta, amount_cents: 1, contributed_on: "2026-03-17" }),
    });
    expect(futuro.corpo.receipt).toMatchObject({ code: "aporte_no_futuro" });
  });
});
