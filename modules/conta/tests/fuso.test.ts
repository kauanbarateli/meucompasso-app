import { describe, expect, it } from "vitest";
import { fusoSugerido } from "../dominio.ts";

const SAO_PAULO = "America/Sao_Paulo";
const LISBOA = "Europe/Lisbon";
const sugerir = (doAparelho: string | undefined, recusados: string[] = [], daConta = SAO_PAULO) =>
  fusoSugerido({ daConta, doAparelho, recusados });

describe("sugestão de fuso", () => {
  it("aparece quando o aparelho está em outro fuso", () => {
    expect(sugerir(LISBOA)).toBe(LISBOA);
  });

  it("não aparece no fuso da conta", () => {
    expect(sugerir(SAO_PAULO)).toBeNull();
  });

  it("outra grafia da mesma região não é outro fuso", () => {
    expect(sugerir("America/Argentina/Buenos_Aires", [], "America/Buenos_Aires")).toBeNull();
  });

  it("recusada, não volta para aquele fuso, e outro ainda é sugerido", () => {
    expect(sugerir(LISBOA, [LISBOA])).toBeNull();
    expect(sugerir("Asia/Tokyo", [LISBOA])).toBe("Asia/Tokyo");
  });

  it.each([undefined, "", "Marte/Olimpo", "+03:00"])(
    "nada a sugerir quando o aparelho diz %s",
    (doAparelho) => {
      expect(sugerir(doAparelho)).toBeNull();
    },
  );

  it("com o fuso da conta fora do que o sistema conhece, sugere o do aparelho", () => {
    expect(sugerir(LISBOA, [], "Regiao/Extinta")).toBe(LISBOA);
  });
});
