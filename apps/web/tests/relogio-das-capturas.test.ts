import { describe, expect, it } from "vitest";
import { rodadaComDataDeHoje } from "../roteiro/relogio-das-capturas.ts";

const roteiros = new Map([
  ["/app/roteiro/hoje.spec.ts", "// capturas: AB-1 --project=next --data-de-hoje\nimport x;"],
  ["/app/roteiro/outro-hoje.spec.ts", "// capturas: AB-2 --data-de-hoje\n"],
  ["/app/roteiro/parado.spec.ts", "// capturas: AB-3 --project=next\n// fala de --data-de-hoje\n"],
]);
/** Como o GitHub pede os roteiros de uma captura. */
const pedir = (...nomes: string[]) => [
  "test",
  "--config",
  "playwright.roteiro.config.ts",
  ...nomes.map((nome) => `roteiro/${nome}\\.spec\\.ts$`),
  "--project=next",
];

describe("relógio das capturas", () => {
  it("anda no dia de hoje quando todos os roteiros pedidos dispensam a data fixa", () => {
    expect(rodadaComDataDeHoje(pedir("hoje"), roteiros)).toBe(true);
    expect(rodadaComDataDeHoje(["test", "roteiro/hoje.spec.ts:12"], roteiros)).toBe(true);
  });

  it("continua parado se um deles ainda conta com a data fixa", () => {
    expect(rodadaComDataDeHoje(pedir("parado"), roteiros)).toBe(false);
    expect(rodadaComDataDeHoje(pedir("hoje", "parado"), roteiros)).toBe(false);
  });

  it("continua parado quando a rodada não diz quais roteiros quer", () => {
    expect(rodadaComDataDeHoje(pedir(), roteiros)).toBe(false);
    expect(rodadaComDataDeHoje(pedir("sumido"), roteiros)).toBe(false);
  });
});
