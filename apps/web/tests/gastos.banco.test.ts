/** Os gastos por semana e por mês pela API, com o relógio controlado (MC19-01). */
import { respostaDoDiaDeGastos, respostaDosGastos } from "@app/financas/contrato";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
// O relógio de prova está em 16/03/2026, 11h em São Paulo.
beforeEach(async () => {
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

async function aplicar(pessoa: Pessoa, comando: string, dados: Record<string, unknown>) {
  const resposta = await pessoa.comando(comando, dados);
  expect(resposta.corpo.receipt, comando).toMatchObject({ result: "applied" });
}
const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }]));

async function lancar(pessoa: Pessoa, campos: Record<string, unknown>) {
  const id = ambiente.novoId();
  await aplicar(pessoa, "criarLancamento", {
    entity_id: id,
    changes: novos({
      kind: "saida",
      amount_cents: 5_000,
      occurred_on: "2026-03-16",
      description: "Compra sintética",
      category: null,
      account_id: null,
      destination_id: null,
      ...campos,
    }),
  });
  return id;
}

async function contaBancaria(pessoa: Pessoa, name: string) {
  const id = ambiente.novoId();
  await aplicar(pessoa, "criarContaBancaria", {
    entity_id: id,
    changes: novos({ name, kind: "corrente", initial_cents: 0 }),
  });
  return id;
}

const ler = async (pessoa: Pessoa, periodo: "semana" | "mes" = "mes") =>
  respostaDosGastos.parse((await pessoa.consulta("gastosDoPeriodo", { periodo })).corpo.data);
const doDia = async (pessoa: Pessoa, dia: string) =>
  respostaDoDiaDeGastos.parse((await pessoa.consulta("gastosDoDia", { dia })).corpo.data);
const total = async (pessoa: Pessoa, periodo: "semana" | "mes" = "mes") =>
  (await ler(pessoa, periodo)).gastos?.total;

describe("o que é gasto", () => {
  it("saída até hoje; transferência, entrada, previsto e excluído não entram", async () => {
    const [de, para] = [await contaBancaria(a, "Uma"), await contaBancaria(a, "Outra")];
    await lancar(a, { amount_cents: 1_000 });
    await lancar(a, { amount_cents: 2_000, account_id: de });
    await lancar(a, { kind: "entrada", amount_cents: 90_000 });
    await lancar(a, {
      kind: "transferencia",
      amount_cents: 80_000,
      account_id: de,
      destination_id: para,
    });
    await lancar(a, { amount_cents: 70_000, occurred_on: "2026-03-17" });
    const excluido = await lancar(a, { amount_cents: 60_000 });
    await aplicar(a, "excluirLancamento", { entity_id: excluido, observed_version: 1 });

    expect(await total(a)).toBe(3_000);
    expect((await doDia(a, "2026-03-16")).lancamentos.map((l) => l.valor)).toEqual([2_000, 1_000]);
    expect((await doDia(a, "2026-03-17")).lancamentos).toEqual([]);
  });

  it("a baixa sem conta bancária entra no dia do pagamento, e sai quando desfeita", async () => {
    const id = ambiente.novoId();
    await aplicar(a, "criarContaAPagar", {
      entity_id: id,
      changes: novos({
        name: "Internet",
        amount_cents: 11_990,
        due_on: "2026-03-05",
        alert_time: null,
      }),
    });
    expect(await total(a)).toBe(0);
    await aplicar(a, "pagarConta", {
      entity_id: id,
      observed_version: 1,
      changes: {
        paid_on: { seen: null, next: "2026-03-12" },
        account_id: { seen: null, next: null },
        category: { seen: null, next: "moradia" },
      },
    });
    expect((await ler(a)).gastos?.categorias).toEqual([
      { categoria: "moradia", valor: 11_990, porcentagem: 100 },
    ]);
    expect((await doDia(a, "2026-03-12")).lancamentos).toHaveLength(1);
    await aplicar(a, "desfazerPagamento", {
      entity_id: id,
      observed_version: 2,
      changes: { paid_on: { seen: "2026-03-12", next: null } },
    });
    expect(await total(a)).toBe(0);
  });

  it("corrigir de março para fevereiro muda os dois meses, e a soma geral não muda", async () => {
    const id = await lancar(a, { amount_cents: 4_000, occurred_on: "2026-03-10" });
    await lancar(a, { amount_cents: 1_000, occurred_on: "2026-02-10" });
    const somaDosDois = async () => {
      const gastos = (await ler(a)).gastos;
      return [gastos?.total, gastos?.comparacao.anterior];
    };
    expect(await somaDosDois()).toEqual([4_000, 1_000]);
    await aplicar(a, "editarLancamento", {
      entity_id: id,
      observed_version: 1,
      changes: { occurred_on: { seen: "2026-03-10", next: "2026-02-10" } },
    });
    expect(await somaDosDois()).toEqual([0, 5_000]);
  });
});

describe("os períodos", () => {
  it("o dia de hoje é o do fuso da conta", async () => {
    const adiante = await ambiente.pessoa({ fuso: "Pacific/Kiritimati" });
    await lancar(adiante, { occurred_on: "2026-03-17" });
    expect(await ler(adiante, "semana")).toMatchObject({
      hoje: "2026-03-17",
      gastos: { de: "2026-03-11", ate: "2026-03-17", total: 5_000 },
    });
  });

  it("sem período pedido vale o mês, e período desconhecido é recusado", async () => {
    expect((await a.consulta("gastosDoPeriodo")).corpo.data).toMatchObject({ periodo: "mes" });
    expect((await a.consulta("gastosDoPeriodo", { periodo: "ano" })).status).toBe(400);
  });
});

describe("de quem é e quando aparece", () => {
  it("o que é de A não chega a B, nem na soma nem no dia", async () => {
    await lancar(a, {});
    expect(await total(b)).toBe(0);
    expect((await doDia(b, "2026-03-16")).lancamentos).toEqual([]);
    expect(await total(a)).toBe(5_000);
  });

  it("ocultos, a resposta não traz número, dia nem categoria, em nenhum período", async () => {
    await lancar(a, { category: "lazer" });
    await aplicar(a, "mudarValoresOcultos", {
      entity_id: a.titular,
      observed_version: 1,
      changes: { hidden: { seen: false, next: true } },
    });
    for (const periodo of ["mes", "semana"] as const) {
      expect(await ler(a, periodo)).toEqual({
        oculto: true,
        versaoDaPreferencia: 2,
        hoje: "2026-03-16",
        periodo,
        gastos: null,
      });
    }
    expect((await doDia(a, "2026-03-16")).lancamentos).toEqual([]);
  });
});

/** Roda no fim, no GitHub, com `MEDIR_GASTOS=1`: o número depende da máquina. */
describe.skipIf(!process.env.MEDIR_GASTOS)("com 20 mil lançamentos", () => {
  it("abrir e trocar de período leva até 2 s no percentil 95", { timeout: 180_000 }, async () => {
    // Espalhados por dois anos até hoje, um terço em cada categoria e o resto sem.
    await ambiente.comoAdmin(
      `INSERT INTO ledger_entries (owner_id, id, kind, amount_cents, occurred_on, description,
         category, origin, created_at, changed_at, changed_channel)
       SELECT $1, gen_random_uuid(), 'saida', 100 + n % 5000, date '2026-03-16' - (n % 730),
         'Sintético', (ARRAY['lazer', 'moradia', NULL])[1 + n % 3], 'manual', now(), now(), 'web'
       FROM generate_series(1, 20000) AS n`,
      [a.titular],
    );
    const tempos: number[] = [];
    // Os primeiros aquecem o processo e não contam.
    for (let volta = -3; volta < 40; volta++) {
      const periodo = volta % 2 ? "semana" : "mes";
      const inicio = performance.now();
      await ler(a, periodo);
      if (volta >= 0) tempos.push(performance.now() - inicio);
    }
    const p95 = tempos.sort((x, y) => x - y)[Math.ceil(tempos.length * 0.95) - 1] as number;
    console.log(`gastosDoPeriodo com 20 mil lançamentos: p95 ${p95.toFixed(0)} ms`);
    expect(p95).toBeLessThanOrEqual(2_000);
  });
});
