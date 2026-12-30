import { diaCivil } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import {
  datasDaRegra,
  horizonte,
  periodoDe,
  proximaGeracao,
  type Regra,
} from "../lib/repeticao.ts";

const mensal = (inicio: string, diaDoMes: number, ate: string | null = null): Regra => ({
  frequencia: "mensal",
  inicio: diaCivil(inicio),
  diaDoMes,
  ate: ate ? diaCivil(ate) : null,
});

describe("o fim de mês", () => {
  it("o dia 31 cai no 30 em abril, no 28 em fevereiro, e volta ao 31", () => {
    expect(datasDaRegra(mensal("2027-01-31", 31), diaCivil("2027-05-31"))).toEqual([
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
      "2027-05-31",
    ]);
  });

  it("em ano bissexto, fevereiro vai ao dia 29", () => {
    expect(datasDaRegra(mensal("2028-01-31", 31), diaCivil("2028-03-31"))).toEqual([
      "2028-01-31",
      "2028-02-29",
      "2028-03-31",
    ]);
  });

  it("todo ano, 29 de fevereiro cai no 28 e volta ao 29 no bissexto", () => {
    const regra: Regra = { ...mensal("2028-02-29", 29), frequencia: "anual" };
    expect(datasDaRegra(regra, diaCivil("2032-12-31"))).toEqual([
      "2028-02-29",
      "2029-02-28",
      "2030-02-28",
      "2031-02-28",
      "2032-02-29",
    ]);
  });

  it("começando no dia já cortado, o dia original continua a valer", () => {
    expect(datasDaRegra(mensal("2027-04-30", 31), diaCivil("2027-05-31"))).toEqual([
      "2027-04-30",
      "2027-05-31",
    ]);
  });
});

it("toda semana anda de sete em sete, e a regra para no dia em que acaba", () => {
  const regra: Regra = { ...mensal("2027-03-01", 1, "2027-03-15"), frequencia: "semanal" };
  expect(datasDaRegra(regra, diaCivil("2027-12-31"))).toEqual([
    "2027-03-01",
    "2027-03-08",
    "2027-03-15",
  ]);
});

it("gera até doze meses adiante", () => {
  expect(horizonte(diaCivil("2027-02-28"))).toBe("2028-02-28");
  expect(horizonte(diaCivil("2028-02-29"))).toBe("2029-02-28");
  expect(datasDaRegra(mensal("2027-03-18", 18), horizonte(diaCivil("2027-03-16")))).toHaveLength(
    12,
  );
});

it("o período junta o mês, o ano ou a semana de segunda a domingo", () => {
  expect(periodoDe("mensal", diaCivil("2027-04-30"))).toBe("2027-04");
  expect(periodoDe("anual", diaCivil("2027-04-30"))).toBe("2027");
  expect(periodoDe("semanal", diaCivil("2027-03-21"))).toBe("2027-03-15");
  expect(periodoDe("semanal", diaCivil("2027-03-15"))).toBe("2027-03-15");
});

it("olha de novo no começo do mês, enquanto a regra passar do horizonte", () => {
  const hoje = diaCivil("2027-03-16");
  expect(proximaGeracao(mensal("2027-03-18", 18), hoje)).toBe("2027-04-01");
  expect(proximaGeracao(mensal("2027-03-18", 18, "2027-08-18"), hoje)).toBeNull();
});
