/** Contas bancárias, lançamentos e a baixa pela API, com o relógio controlado (MC18-02). */
import { readFileSync } from "node:fs";
import { respostaDoExtrato } from "@app/financas/contrato";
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

async function contaBancaria(pessoa: Pessoa, nome = "Corrente", saldo = 100_000) {
  const id = ambiente.novoId();
  await aplicar(pessoa, "criarContaBancaria", {
    entity_id: id,
    changes: novos({ name: nome, kind: "corrente", initial_cents: saldo }),
  });
  return id;
}

async function lancar(pessoa: Pessoa, campos: Record<string, unknown>) {
  const id = ambiente.novoId();
  await aplicar(pessoa, "criarLancamento", {
    entity_id: id,
    changes: novos({
      kind: "saida",
      amount_cents: 5_000,
      occurred_on: "2026-03-16",
      description: "Almoço",
      category: "alimentacao",
      account_id: null,
      destination_id: null,
      ...campos,
    }),
  });
  return id;
}

async function contaAPagar(pessoa: Pessoa) {
  const id = ambiente.novoId();
  await aplicar(pessoa, "criarContaAPagar", {
    entity_id: id,
    changes: novos({
      name: "Internet",
      amount_cents: 11_990,
      due_on: "2026-03-18",
      alert_time: null,
    }),
  });
  return id;
}

const pagar = (pessoa: Pessoa, id: string, contaDoBanco: string | null = null) =>
  aplicar(pessoa, "pagarConta", {
    entity_id: id,
    observed_version: 1,
    changes: {
      paid_on: { seen: null, next: "2026-03-16" },
      account_id: { seen: null, next: contaDoBanco },
      category: { seen: null, next: null },
    },
  });
const desfazer = (pessoa: Pessoa, id: string) =>
  aplicar(pessoa, "desfazerPagamento", {
    entity_id: id,
    observed_version: 2,
    changes: { paid_on: { seen: "2026-03-16", next: null } },
  });

const extrato = async (pessoa: Pessoa, mes = "2026-03") =>
  respostaDoExtrato.parse((await pessoa.consulta("extratoDoMes", { mes })).corpo.data);
const gravados = (pessoa: Pessoa) =>
  ambiente.comoAdmin("SELECT * FROM ledger_entries WHERE owner_id = $1", [pessoa.titular]);

describe("saldo e resultado", () => {
  it("sem conta bancária é sem saldo; com saldo zero, é zero", async () => {
    expect(await extrato(a)).toMatchObject({ saldo: null, resultado: 0, lancamentos: [] });
    await contaBancaria(a, "Carteira", 0);
    expect((await extrato(a)).saldo).toBe(0);
  });

  it("o de ontem altera o saldo de hoje, e o previsto aparece sem alterar", async () => {
    const corrente = await contaBancaria(a);
    await lancar(a, { account_id: corrente, occurred_on: "2026-03-15" });
    await lancar(a, { account_id: corrente, occurred_on: "2026-03-17", amount_cents: 7_000 });

    const lido = await extrato(a);
    expect(lido).toMatchObject({ saldo: 95_000, resultado: -5_000 });
    expect(lido.lancamentos).toMatchObject([
      { dia: "2026-03-17", previsto: true },
      { dia: "2026-03-15", previsto: false },
    ]);
  });

  it("transferir R$ 200 não muda o total nem o resultado", async () => {
    const corrente = await contaBancaria(a);
    const poupanca = await contaBancaria(a, "Poupança", 0);
    await lancar(a, {
      kind: "transferencia",
      amount_cents: 20_000,
      category: null,
      account_id: corrente,
      destination_id: poupanca,
    });

    const lido = await extrato(a);
    expect(lido).toMatchObject({ saldo: 100_000, resultado: 0 });
    const saldos = lido.contasBancarias.map(({ id, saldo }) => [id, saldo]);
    expect(Object.fromEntries(saldos)).toEqual({ [corrente]: 80_000, [poupanca]: 20_000 });
    expect(lido.lancamentos).toHaveLength(1);
  });

  it("as contas ficam na ordem em que nasceram, e no mesmo instante pelo identificador", async () => {
    // O relógio de prova não anda sozinho: estas duas nascem no mesmo instante.
    const juntas = [await contaBancaria(a), await contaBancaria(a, "Poupança")];
    ambiente.relogio.avancar(1_000);
    const depois = await contaBancaria(a, "Reserva");
    const esperada = [...juntas.sort(), depois];
    const ordem = async () => (await extrato(a)).contasBancarias.map(({ id }) => id);
    expect(await ordem()).toEqual(esperada);

    // Mexer numa conta não a troca de lugar.
    await aplicar(a, "editarContaBancaria", {
      entity_id: juntas[0],
      observed_version: 1,
      changes: { initial_cents: { seen: 100_000, next: 1 } },
    });
    expect(await ordem()).toEqual(esperada);
  });

  it("recusa transferência para a mesma conta e conta que não é de quem pede", async () => {
    const corrente = await contaBancaria(a);
    const deB = await contaBancaria(b);
    for (const [destino, code] of [
      [corrente, "lancamento_invalido"],
      [deB, "conta_indisponivel"],
    ] as const) {
      const resposta = await a.comando("criarLancamento", {
        entity_id: ambiente.novoId(),
        changes: novos({
          kind: "transferencia",
          amount_cents: 100,
          occurred_on: "2026-03-16",
          description: "Entre contas",
          category: null,
          account_id: corrente,
          destination_id: destino,
        }),
      });
      expect(resposta.corpo.receipt, code).toMatchObject({ code });
    }
    expect(await gravados(a)).toEqual([]);
  });
});

describe("a baixa e o lançamento", () => {
  it("nascem juntos e se desfazem juntos", async () => {
    const corrente = await contaBancaria(a);
    const id = await contaAPagar(a);
    await pagar(a, id, corrente);
    expect(await extrato(a)).toMatchObject({
      saldo: 88_010,
      resultado: -11_990,
      lancamentos: [{ descricao: "Internet", valor: 11_990, daBaixa: true }],
    });

    await desfazer(a, id);
    expect(await extrato(a)).toMatchObject({ saldo: 100_000, resultado: 0, lancamentos: [] });
    expect((await gravados(a))[0]).toHaveProperty("deleted_at", expect.anything());
  });

  it("excluída a conta paga, o lançamento dela pode sair, e o desfazer devolve", async () => {
    const corrente = await contaBancaria(a);
    const id = await contaAPagar(a);
    await pagar(a, id, corrente);
    await aplicar(a, "excluirContaAPagar", { entity_id: id, observed_version: 2, changes: {} });
    const [solto] = (await extrato(a)).lancamentos;
    expect(solto).toMatchObject({ daBaixa: true, daContaExcluida: true });

    await aplicar(a, "excluirLancamento", {
      entity_id: solto?.id,
      observed_version: 1,
      changes: {},
    });
    expect(await extrato(a)).toMatchObject({ saldo: 100_000, resultado: 0, lancamentos: [] });

    await aplicar(a, "restaurarLancamento", {
      entity_id: solto?.id,
      observed_version: 2,
      changes: { deleted: { seen: true, next: false } },
    });
    expect((await extrato(a)).saldo).toBe(88_010);
  });

  it("restaurada a conta depois de o lançamento sair, ela volta a pagar", async () => {
    const corrente = await contaBancaria(a);
    const id = await contaAPagar(a);
    await pagar(a, id, corrente);
    await aplicar(a, "excluirContaAPagar", { entity_id: id, observed_version: 2, changes: {} });
    const [solto] = (await extrato(a)).lancamentos;
    await aplicar(a, "excluirLancamento", {
      entity_id: solto?.id,
      observed_version: 1,
      changes: {},
    });
    await aplicar(a, "restaurarContaAPagar", {
      entity_id: id,
      observed_version: 3,
      changes: { deleted: { seen: true, next: false } },
    });

    expect((await a.consulta("detalheDaConta", { id })).corpo.data).toMatchObject({ pagaEm: null });
    const voltar = await a.comando("restaurarLancamento", {
      entity_id: solto?.id,
      observed_version: 2,
      changes: { deleted: { seen: true, next: false } },
    });
    expect(voltar.corpo.receipt).toMatchObject({ result: "rejected" });
    expect(await extrato(a)).toMatchObject({ saldo: 100_000, lancamentos: [] });
  });

  it("sem conta bancária entra no gasto do mês e não muda saldo", async () => {
    await contaBancaria(a);
    await pagar(a, await contaAPagar(a));
    expect(await extrato(a)).toMatchObject({ saldo: 100_000, resultado: -11_990 });
  });

  it("o lançamento da baixa só muda de conta e categoria, e não se exclui por aqui", async () => {
    const corrente = await contaBancaria(a);
    await pagar(a, await contaAPagar(a));
    const [linha] = (await extrato(a)).lancamentos;
    const no = { entity_id: linha?.id, observed_version: linha?.version };

    for (const [comando, changes] of [
      ["editarLancamento", { amount_cents: { seen: 11_990, next: 1 } }],
      ["excluirLancamento", {}],
    ] as const) {
      const resposta = await a.comando(comando, { ...no, changes });
      expect(resposta.corpo.receipt, comando).toMatchObject({ code: "lancamento_da_baixa" });
    }
    await aplicar(a, "editarLancamento", {
      ...no,
      changes: { account_id: { seen: null, next: corrente } },
    });
    expect((await extrato(a)).saldo).toBe(88_010);
  });

  it("a baixa antiga ganha um lançamento só, por mais que a migração rode", async () => {
    await pagar(a, await contaAPagar(a));
    // Como estava antes deste ticket: o pagamento sem lançamento.
    await ambiente.comoAdmin("DELETE FROM ledger_entries WHERE owner_id = $1", [a.titular]);
    const migracao = readFileSync(
      new URL("../../../infra/banco/migracoes/202612271080_lancamentos.sql", import.meta.url),
      "utf8",
    );
    const copia = /^INSERT INTO ledger_entries[\s\S]*?DO NOTHING;$/m.exec(migracao)?.[0] as string;
    await ambiente.comoAdmin(copia, []);
    await ambiente.comoAdmin(copia, []);

    expect(await gravados(a)).toMatchObject([
      { amount_cents: 11_990, account_id: null, category: null, origin: "conta_a_pagar" },
    ]);
  });
});

describe("excluir e contas A e B", () => {
  it("excluir um lançamento pode ser desfeito", async () => {
    const corrente = await contaBancaria(a);
    const id = await lancar(a, { account_id: corrente });
    await aplicar(a, "excluirLancamento", { entity_id: id, observed_version: 1, changes: {} });
    expect(await extrato(a)).toMatchObject({ saldo: 100_000, lancamentos: [] });
    await aplicar(a, "restaurarLancamento", {
      entity_id: id,
      observed_version: 2,
      changes: { deleted: { seen: true, next: false } },
    });
    expect((await extrato(a)).saldo).toBe(95_000);
  });

  it("B não vê nem mexe no dinheiro de A", async () => {
    const corrente = await contaBancaria(a, "Só de A");
    const id = await lancar(a, { account_id: corrente });

    expect(await extrato(b)).toMatchObject({ saldo: null, contasBancarias: [], lancamentos: [] });
    for (const [comando, entidade, changes] of [
      ["editarContaBancaria", corrente, { name: { seen: "Só de A", next: "De B" } }],
      ["editarLancamento", id, { description: { seen: "Almoço", next: "De B" } }],
      ["excluirLancamento", id, {}],
    ] as const) {
      const resposta = await b.comando(comando, {
        entity_id: entidade,
        observed_version: 1,
        changes,
      });
      expect(resposta.corpo.receipt, comando).toMatchObject({ code: "nao_encontrado" });
    }
    expect((await extrato(a)).saldo).toBe(95_000);
  });
});
