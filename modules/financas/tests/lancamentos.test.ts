import { diaCivil } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import {
  type ContaBancaria,
  type Lancamento,
  lerSaldo,
  recusaDoLancamento,
  resultadoDoMes,
  saldoDaConta,
  saldoTotal,
} from "../dominio.ts";

const HOJE = diaCivil("2027-03-16");
const corrente: ContaBancaria = { id: "corrente", saldoInicial: 100_000 };
const poupanca: ContaBancaria = { id: "poupanca", saldoInicial: 50_000 };
const lancamento = (
  tipo: Lancamento["tipo"],
  valor: number,
  dia = "2027-03-10",
  conta: string | null = "corrente",
  destino: string | null = null,
): Lancamento => ({ tipo, valor, dia: diaCivil(dia), conta, destino });

const base = [lancamento("entrada", 300_000), lancamento("saida", 48_000, "2027-03-15")];
const transferir = lancamento("transferencia", 20_000, "2027-03-11", "corrente", "poupanca");

it("lê o saldo inicial, também zero e negativo", () => {
  expect([lerSaldo("0"), lerSaldo("0,00"), lerSaldo("-1.500,50"), lerSaldo("R$ 20")]).toEqual([
    0, 0, -150_050, 2_000,
  ]);
  expect(lerSaldo("--1")).toBeNull();
});

describe("saldo", () => {
  it("soma o saldo inicial com o que aconteceu", () => {
    expect(saldoDaConta(corrente, base, HOJE)).toBe(352_000);
    expect(saldoTotal([corrente, poupanca], base, HOJE)).toBe(402_000);
  });

  it("sem conta bancária é sem saldo, e zero é zero", () => {
    expect(saldoTotal([], base, HOJE)).toBeNull();
    expect(saldoTotal([{ id: "vazia", saldoInicial: 0 }], base, HOJE)).toBe(0);
  });

  it("o lançamento de ontem altera o de hoje, e o previsto não", () => {
    const ontem = lancamento("saida", 1_000, "2027-03-15");
    const deHoje = lancamento("saida", 2_000, "2027-03-16");
    const amanha = lancamento("saida", 4_000, "2027-03-17");
    expect(saldoDaConta(corrente, [ontem], HOJE)).toBe(99_000);
    expect(saldoDaConta(corrente, [ontem, deHoje, amanha], HOJE)).toBe(97_000);
  });

  it("o que não tem conta não muda saldo nenhum", () => {
    const semConta = lancamento("saida", 9_900, "2027-03-10", null);
    expect(saldoTotal([corrente, poupanca], [semConta], HOJE)).toBe(150_000);
    expect(resultadoDoMes([semConta], "2027-03", HOJE)).toBe(-9_900);
  });
});

describe("transferência", () => {
  it("move R$ 200 entre as contas sem mudar o total nem o resultado", () => {
    expect(saldoDaConta(corrente, [transferir], HOJE)).toBe(80_000);
    expect(saldoDaConta(poupanca, [transferir], HOJE)).toBe(70_000);
    expect(saldoTotal([corrente, poupanca], [transferir], HOJE)).toBe(150_000);
    expect(resultadoDoMes([...base, transferir], "2027-03", HOJE)).toBe(
      resultadoDoMes(base, "2027-03", HOJE),
    );
  });

  it("pede duas contas diferentes", () => {
    expect(recusaDoLancamento(transferir)).toBeNull();
    expect(recusaDoLancamento({ ...transferir, destino: "corrente" })).toBeTruthy();
    expect(recusaDoLancamento({ ...transferir, destino: null })).toBeTruthy();
    expect(recusaDoLancamento({ tipo: "saida", conta: null, destino: "poupanca" })).toBeTruthy();
  });
});

describe("resultado do mês", () => {
  it("conta só o mês, e só o que já chegou", () => {
    const outros = [
      lancamento("saida", 5_000, "2027-02-28"),
      lancamento("entrada", 7_000, "2027-03-17"),
    ];
    expect(resultadoDoMes([...base, ...outros], "2027-03", HOJE)).toBe(252_000);
  });

  it("desfazer tira o lançamento, e o saldo volta", () => {
    const baixa = lancamento("saida", 11_990, "2027-03-16");
    expect(saldoDaConta(corrente, [...base, baixa], HOJE)).toBe(340_010);
    expect(saldoDaConta(corrente, base, HOJE)).toBe(352_000);
  });
});
