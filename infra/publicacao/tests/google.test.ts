import { describe, expect, it } from "vitest";
import { conferirGoogle } from "../lib/google.ts";

const chaves = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"];

describe("variáveis do Google antes de publicar", () => {
  it.each([
    ["nenhuma", []],
    ["as duas chaves", chaves],
    ["a leitura do Gmail sem o envio", [...chaves, "GOOGLE_GMAIL_LEITURA"]],
    ["a leitura e o envio", [...chaves, "GOOGLE_GMAIL_LEITURA", "GOOGLE_GMAIL_ENVIO"]],
  ])("passa com %s", (_caso, nomes) => {
    expect(() => conferirGoogle(nomes)).not.toThrow();
  });

  it.each([
    ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", ["GOOGLE_CLIENT_ID"]],
    ["GOOGLE_CLIENT_SECRET", "GOOGLE_CLIENT_ID", ["GOOGLE_CLIENT_SECRET"]],
    ["GOOGLE_GMAIL_ENVIO", "GOOGLE_GMAIL_LEITURA", [...chaves, "GOOGLE_GMAIL_ENVIO"]],
  ])("recusa %s sem %s", (sobra, falta, nomes) => {
    expect(() => conferirGoogle(nomes)).toThrow(`há ${sobra} sem ${falta}`);
  });

  it("diz tudo o que está solto de uma vez", () => {
    expect(() => conferirGoogle(["GOOGLE_CLIENT_ID", "GOOGLE_GMAIL_ENVIO"])).toThrow(
      /sem GOOGLE_CLIENT_SECRET[\s\S]*sem GOOGLE_GMAIL_LEITURA[\s\S]*Nada foi publicado/,
    );
  });
});
