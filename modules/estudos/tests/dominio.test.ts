import { diaCivil, fuso, instante } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import { contagemDeAulas, fraseDaProva, proximaProva, situacaoSugerida } from "../dominio.ts";

const aulas = (total: number, concluidas: number) =>
  Array.from({ length: total }, (_, indice) => ({ concluida: indice < concluidas }));

describe("aulas de um curso", () => {
  it("soma as aulas de todas as matérias, sem calcular média dos percentuais", () => {
    const lido = contagemDeAulas([aulas(6, 4), aulas(8, 4), aulas(8, 3), aulas(8, 1)]);
    expect(lido).toEqual({ concluidas: 12, contam: 30, canceladas: 0, porcentagem: 40 });
  });
  it("sem aulas não apresenta porcentagem", () => {
    expect(contagemDeAulas([[], []]).porcentagem).toBeNull();
  });
  it("sugere situação a partir das aulas, sem confundir a ausência delas com conclusão", () => {
    expect(situacaoSugerida([])).toBe("a_comecar");
    expect(situacaoSugerida(aulas(2, 0))).toBe("a_comecar");
    expect(situacaoSugerida(aulas(2, 1))).toBe("em_andamento");
    expect(situacaoSugerida(aulas(2, 2))).toBe("concluida");
  });
});

describe("prova no dia civil da conta", () => {
  const agora = instante("2026-03-16T02:00:00Z");
  const conta = fuso("America/Fortaleza");
  it("considera o dia da conta e escreve hoje, amanhã e os dias que faltam", () => {
    expect(fraseDaProva(diaCivil("2026-03-15"), agora, conta)).toBe("É hoje");
    expect(fraseDaProva(diaCivil("2026-03-16"), agora, conta)).toBe("É amanhã");
    expect(fraseDaProva(diaCivil("2026-03-20"), agora, conta)).toBe("Faltam 5 dias");
    expect(fraseDaProva(diaCivil("2026-03-14"), agora, conta)).toBeNull();
  });
  it("não destaca prova passada ou sem data", () => {
    const provas = [
      { nome: "Anterior", data: diaCivil("2026-03-14") },
      { nome: "Sem data", data: null },
      { nome: "Próxima", data: diaCivil("2026-03-16") },
      { nome: "Depois", data: diaCivil("2026-03-20") },
    ];
    expect(proximaProva(provas, agora, conta)?.nome).toBe("Próxima");
  });
});
