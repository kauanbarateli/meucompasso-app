import { describe, expect, it } from "vitest";
import { enderecoDaAssinatura } from "../telas/assinatura.tsx";

describe("endereço da assinatura", () => {
  it("resolve o arquivo configurado na raiz da casca web", () => {
    expect(enderecoDaAssinatura("./assinatura.svg", null)).toBe("/assinatura.svg");
  });
  it("resolve o arquivo junto do pacote local", () => {
    expect(enderecoDaAssinatura("./assinatura.svg", "file:///pacote/")).toBe(
      "file:///pacote/assinatura.svg",
    );
  });
  it("preserva endereços absolutos", () => {
    expect(enderecoDaAssinatura("https://exemplo.invalid/marca.svg", null)).toBe(
      "https://exemplo.invalid/marca.svg",
    );
  });
});
