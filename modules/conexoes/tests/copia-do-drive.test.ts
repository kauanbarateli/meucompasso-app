import { describe, expect, it } from "vitest";
import { recusaDaCopiaDoGoogle } from "../dominio.ts";

describe("escolha de cópia do Google", () => {
  it("recusa quando o dono proíbe, mesmo com confirmação", () => {
    expect(recusaDaCopiaDoGoogle({ podeBaixar: false, organizacao: "sim", confirmou: true })).toBe(
      "download_proibido",
    );
  });
  it.each(["sim", "desconhecida"] as const)(
    "pede confirmação quando organização é %s",
    (organizacao) => {
      expect(recusaDaCopiaDoGoogle({ podeBaixar: true, organizacao, confirmou: false })).toBe(
        "confirmacao_necessaria",
      );
      expect(recusaDaCopiaDoGoogle({ podeBaixar: true, organizacao, confirmou: true })).toBeNull();
    },
  );
});
