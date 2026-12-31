import { expect, it } from "vitest";
import { trocaDeResponsaveis } from "../dominio.ts";

it("separa quem entra, sai e fica sem repetir pessoas", () => {
  const antes = ["1", "2", "2"];
  const depois = ["2", "3", "3"];
  expect(trocaDeResponsaveis(antes, depois, "1")).toEqual({
    saem: ["1"],
    entram: ["3"],
    ficam: ["2"],
    titularContinua: false,
  });
});

it("mantém a tarefa quando a pessoa segue corresponsável", () => {
  expect(trocaDeResponsaveis(["1"], ["1", "2"], "1")).toEqual({
    saem: [],
    entram: ["2"],
    ficam: ["1"],
    titularContinua: true,
  });
});
