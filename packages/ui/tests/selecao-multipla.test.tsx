import { describe, expect, it } from "vitest";
import { selecionar } from "../selecao-multipla.tsx";

describe("seleção múltipla", () => {
  const ordem = ["a", "b", "c", "d"];
  it("seleciona intervalo na ordem visível a partir da âncora", () => {
    const inicial = selecionar({ escolhidos: new Set(), ancora: null }, ordem, "b");
    const final = selecionar(inicial, ordem, "d", { intervalo: true });
    expect([...final.escolhidos]).toEqual(["b", "c", "d"]);
  });
  it("Command alterna um item sem apagar os outros", () => {
    const inicial = selecionar({ escolhidos: new Set(["a", "b"]), ancora: "a" }, ordem, "b", {
      adicionar: true,
    });
    expect([...inicial.escolhidos]).toEqual(["a"]);
    expect(selecionar(inicial, ordem, "ausente")).toBe(inicial);
  });
});
