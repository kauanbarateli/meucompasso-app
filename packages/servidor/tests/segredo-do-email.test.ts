/** O segredo versionado da fila de e-mail. Só dado sintético. */
import { describe, expect, it } from "vitest";
import { conferirEnvio } from "../email.ts";
import {
  lerSegredoDoEmail,
  SEGREDO_DE_DESENVOLVIMENTO,
  segredoDoEmail,
} from "../lib/segredo-do-email.ts";

const [NOVO, VELHO] = ["n".repeat(43), "v".repeat(43)];

describe("o segredo do e-mail", () => {
  it("o primeiro grava, e os demais só leem", () => {
    const lido = lerSegredoDoEmail(`2:${NOVO},1:${VELHO}`);

    expect(lido.atual).toBe(2);
    expect([...lido.porNumero]).toEqual([
      [2, NOVO],
      [1, VELHO],
    ]);
  });

  it.each(["", NOVO, "1:curto", `1:${NOVO},1:${VELHO}`, `0:${NOVO}`])(
    "recusa o formato, sem repetir o valor: %j",
    (texto) => {
      expect(() => lerSegredoDoEmail(texto)).toThrow(/^EMAIL_SEGREDO em formato inválido\.$/);
    },
  );

  it("é exigido só quando há envio de verdade", () => {
    expect(() => segredoDoEmail(undefined, { deVerdade: true })).toThrow(/EMAIL_SEGREDO/);
    expect(segredoDoEmail("", { deVerdade: false })).toBe(SEGREDO_DE_DESENVOLVIMENTO);
    expect(lerSegredoDoEmail(SEGREDO_DE_DESENVOLVIMENTO).atual).toBe(1);
  });
});

describe("o que o ambiente diz do envio", () => {
  const conferir = (remetente: string, segredo?: string) =>
    conferirEnvio(remetente, segredo, { deVerdade: false });

  it.each(["", "sem-arroba", "a@exemplo.invalid\r\nBcc: b@x.invalid"])(
    "remetente %j desliga o e-mail",
    (remetente) => {
      expect(conferir(remetente)).toEqual({ desligado: "remetente_invalido" });
    },
  );

  it("segredo em formato errado, ou em falta com envio de verdade, também desliga", () => {
    expect(conferir("a@exemplo.invalid", NOVO)).toEqual({ desligado: "segredo_invalido" });
    expect(conferirEnvio("a@exemplo.invalid", undefined, { deVerdade: true })).toEqual({
      desligado: "segredo_invalido",
    });
  });
});
