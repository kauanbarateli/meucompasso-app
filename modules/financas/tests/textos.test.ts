import { describe, expect, it } from "vitest";
import { mesComAno, situacao, vencimentoPorExtenso } from "../lib/textos.ts";

const HOJE = "2027-03-16";
const conta = (vencimento: string, horaDoAviso: string | null, pagaEm: string | null = null) => ({
  vencimento,
  horaDoAviso,
  pagaEm,
});

describe("a situação em palavras", () => {
  it("diz que venceu, e há quantos dias", () => {
    expect(situacao(conta("2027-03-15", "17:00"), HOJE).texto).toBe("Vencida há 1 dia");
    expect(situacao(conta("2027-02-20", null), HOJE).texto).toBe("Vencida há 24 dias");
  });

  it("diz quando avisa, ou que não avisa", () => {
    expect(situacao(conta(HOJE, "17:00"), HOJE).texto).toBe("Hoje às 17:00");
    expect(situacao(conta("2027-03-18", "09:00"), HOJE).texto).toBe("18 mar às 09:00");
    expect(situacao(conta("2027-03-18", null), HOJE).texto).toBe("Sem aviso");
  });

  it("diz quando foi paga, mesmo depois do vencimento", () => {
    expect(situacao(conta("2027-03-01", null, "2027-03-02"), HOJE).texto).toBe("Paga em 2 mar");
    expect(situacao(conta(HOJE, null, HOJE), HOJE).texto).toBe("Paga hoje");
  });
});

it("escreve o mês e o vencimento por extenso", () => {
  expect(mesComAno("2027-03")).toBe("Março de 2027");
  expect(vencimentoPorExtenso(HOJE, HOJE)).toBe("Vence hoje, 16 de março");
  expect(vencimentoPorExtenso("2027-03-18", HOJE)).toBe("Vence em 18 de março");
  expect(vencimentoPorExtenso("2026-12-30", HOJE)).toBe("Venceu em 30 de dezembro de 2026");
});
