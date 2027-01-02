import { describe, expect, it } from "vitest";
import { itemDoCompromisso } from "../lib/compromissos.ts";
import { idDoAviso, itemDoCompromisso as noAparelho } from "../lib/ids-no-aparelho.ts";

describe("o identificador dos avisos no aparelho", () => {
  it("dá ao compromisso o mesmo identificador do serviço", () => {
    for (const chave of [
      "",
      '["agenda","0199a1b2-0000-7000-8000-000000000001",null]',
      '["agenda","0199a1b2-0000-7000-8000-000000000001","2026-03-03T17:00:00.000Z"]',
      "reunião de condomínio, às 19h — salão".repeat(4),
    ]) {
      expect(noAparelho(chave)).toBe(itemDoCompromisso(chave));
    }
  });

  it("dá ao mesmo aviso do mesmo item sempre o mesmo identificador", () => {
    const item = noAparelho("um");
    expect(idDoAviso(item, "2026-03-03T17:00")).toBe(idDoAviso(item, "2026-03-03T17:00"));
    expect(idDoAviso(item, "2026-03-03T17:00")).not.toBe(idDoAviso(item, "2026-03-04T17:00"));
  });
});
