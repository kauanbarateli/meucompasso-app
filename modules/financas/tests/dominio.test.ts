import { somar } from "@app/base/dinheiro";
import { diaCivil } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import {
  type Conta,
  diasEntre,
  lerValor,
  limitesDoMes,
  listaDoMes,
  paraOPainel,
  recusaDoPagamento,
  somarMeses,
  vencida,
} from "../dominio.ts";

const conta = (nome: string, vencimento: string, valor: number, pagaEm?: string): Conta => ({
  nome,
  valor,
  vencimento: diaCivil(vencimento),
  pagaEm: pagaEm ? diaCivil(pagaEm) : null,
});
const HOJE = diaCivil("2027-03-16");

describe("o valor digitado", () => {
  it.each([
    ["148", 14800],
    ["148,00", 14800],
    ["148.00", 14800],
    ["148,9", 14890],
    ["1.148", 114800],
    ["1.148,00", 114800],
    ["R$ 0,01", 1],
    ["9.999.999,99", 999_999_999],
  ])("lê %s", (texto, centavos) => {
    expect(lerValor(texto)).toBe(centavos);
  });

  it.each(["", "0", "0,00", "-1", "abc", "1,234", "1.1480", "14.8", "10.000.000,00", "1e3"])(
    "recusa %s",
    (texto) => {
      expect(lerValor(texto)).toBeNull();
    },
  );

  it("lê 1.14 como um real e catorze centavos", () => {
    expect(lerValor("1.14")).toBe(114);
  });
});

it("soma dez vezes dez centavos sem perder nenhum", () => {
  expect(somar(Array.from({ length: 10 }, () => lerValor("0,10") as number))).toBe(100);
});

describe("o mês e as vencidas", () => {
  const contas = [
    conta("Internet", "2027-03-18", 11990),
    conta("Energia elétrica", "2027-03-16", 14800),
    conta("Água", "2027-02-20", 5000),
    conta("Aluguel", "2027-03-05", 100000, "2027-03-05"),
    conta("Telefone", "2027-04-02", 7000),
  ];

  it("lista o mês, soma só o que falta e separa as vencidas de outros meses", () => {
    const lista = listaDoMes(contas, "2027-03", HOJE);
    expect(lista.contas.map(({ nome }) => nome)).toEqual([
      "Aluguel",
      "Energia elétrica",
      "Internet",
    ]);
    expect(lista.aPagar).toBe(26790);
    expect(lista.vencidas.map(({ nome }) => nome)).toEqual(["Água"]);
    expect(lista.vencidasAPagar).toBe(5000);
  });

  it("não considera vencida a de hoje nem a paga", () => {
    expect(vencida(conta("Hoje", "2027-03-16", 1), HOJE)).toBe(false);
    expect(vencida(conta("Ontem", "2027-03-15", 1), HOJE)).toBe(true);
    expect(vencida(conta("Paga", "2027-03-01", 1, "2027-03-02"), HOJE)).toBe(false);
    expect(diasEntre(diaCivil("2027-02-20"), HOJE)).toBe(24);
  });

  it("no Painel, põe as vencidas primeiro, mostra quatro e conta as que faltam", () => {
    const painel = paraOPainel([...contas, conta("Condomínio", "2027-05-01", 1)]);
    expect(painel.linhas.map(({ nome }) => nome)).toEqual([
      "Água",
      "Energia elétrica",
      "Internet",
      "Telefone",
    ]);
    expect(painel.faltam).toBe(1);
  });
});

it("anda pelos meses, também na virada do ano", () => {
  expect(somarMeses("2027-12", 1)).toBe("2028-01");
  expect(somarMeses("2027-01", -1)).toBe("2026-12");
  expect(limitesDoMes("2028-02")).toEqual({ de: "2028-02-01", ate: "2028-02-29" });
});

it("recusa pagamento no futuro", () => {
  expect(recusaDoPagamento(diaCivil("2027-03-17"), HOJE)).toBeTruthy();
  expect(recusaDoPagamento(HOJE, HOJE)).toBeNull();
});
