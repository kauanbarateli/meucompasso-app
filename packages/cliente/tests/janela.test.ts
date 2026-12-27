import { describe, expect, it } from "vitest";
import { abrirJanela, fecharJanela, type JanelaDaVez, nenhumaJanela } from "../lib/janela.ts";

describe("uma janela de cada vez", () => {
  const primeira: JanelaDaVez<string> = abrirJanela<string>(nenhumaJanela, "conta bancária");

  it("fecha a que está aberta", () => {
    expect(fecharJanela(primeira, primeira.vez).aberta).toBeNull();
  });

  it("o aviso atrasado da anterior não fecha a que foi pedida depois", () => {
    const fechada = fecharJanela(primeira, primeira.vez);
    const segunda = abrirJanela(fechada, "lançamento");
    expect(fecharJanela(segunda, primeira.vez)).toBe(segunda);
  });

  it("pedida antes de a anterior avisar, a mesma janela nasce de novo", () => {
    const segunda = abrirJanela(primeira, "conta bancária");
    expect(segunda.vez).not.toBe(primeira.vez);
    expect(fecharJanela(segunda, primeira.vez)).toBe(segunda);
  });
});
