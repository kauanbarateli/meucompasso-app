import { describe, expect, it } from "vitest";
import {
  dividirEmParcelas,
  formatarCentavos,
  formatarReais,
  lerReais,
  somar,
} from "../dinheiro.ts";

describe("divisão em parcelas", () => {
  it("R$ 100,00 em três parcelas soma R$ 100,00, com a sobra na primeira", () => {
    const parcelas = dividirEmParcelas(10_000, 3);
    expect(parcelas).toEqual([3334, 3333, 3333]);
    expect(somar(parcelas)).toBe(10_000);
  });

  it("junta toda a sobra na primeira parcela", () => {
    expect(dividirEmParcelas(10_000, 6)).toEqual([1670, 1666, 1666, 1666, 1666, 1666]);
  });

  it("divide valor negativo com os mesmos módulos", () => {
    expect(dividirEmParcelas(-10_000, 3)).toEqual([-3334, -3333, -3333]);
  });

  it("aceita total menor que o número de parcelas", () => {
    expect(dividirEmParcelas(2, 3)).toEqual([2, 0, 0]);
  });

  it("recusa número de parcelas que não seja inteiro positivo", () => {
    for (const parcelas of [0, -1, 1.5, Number.NaN]) {
      expect(() => dividirEmParcelas(100, parcelas)).toThrow(RangeError);
    }
  });

  it("recusa total que não seja inteiro em centavos", () => {
    expect(() => dividirEmParcelas(100.5, 2)).toThrow(RangeError);
  });
});

describe("leitura e escrita em reais", () => {
  it("soma 0,10 e 0,20 sem erro de ponto flutuante", () => {
    expect(somar([lerReais("0,10") ?? 0, lerReais("0,20") ?? 0])).toBe(30);
  });

  it("escreve com e sem símbolo", () => {
    expect(formatarReais(123_456).replace(/\s/g, " ")).toBe("R$ 1.234,56");
    expect(formatarReais(123_456, { oculto: true })).toBe("R$ ••••");
    expect(formatarCentavos(123_456)).toBe("1234,56");
    expect(formatarCentavos(-1)).toBe("-0,01");
  });

  it("lê os formatos pt-BR e decimal", () => {
    for (const texto of ["1.234,56", "1234,56", "1234.56", "R$ 1.234,56", "1,234.56"]) {
      expect(lerReais(texto)).toBe(123_456);
    }
    expect(lerReais("-1234,56")).toBe(-123_456);
    expect(lerReais(".5")).toBe(50);
  });

  it("arredonda a terceira casa sem perder centavo", () => {
    expect(lerReais("1,005")).toBe(101);
    expect(lerReais("1,0049")).toBe(100);
    expect(lerReais("-1,255")).toBe(-125);
    expect(lerReais("-1,2551")).toBe(-126);
    expect(lerReais("-0,001")).toBe(0);
  });

  it("recusa texto sem valor ou com separadores incompatíveis", () => {
    for (const texto of ["", "R$", "-", ".", "1,2,3", "1.2.3", "--1", "1-2"]) {
      expect(lerReais(texto)).toBeNull();
    }
  });

  it("vai até o maior inteiro seguro e não além", () => {
    expect(lerReais("90071992547409,91")).toBe(Number.MAX_SAFE_INTEGER);
    expect(lerReais("90071992547409,92")).toBeNull();
    expect(formatarCentavos(Number.MAX_SAFE_INTEGER - 1)).toBe("90071992547409,90");
  });

  it("não formata centavos inválidos", () => {
    for (const valor of [Number.NaN, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => formatarReais(valor)).toThrow(RangeError);
    }
  });
});
