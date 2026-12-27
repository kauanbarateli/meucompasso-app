import { expect, it } from "vitest";
import { cookieDeAparencia, lerCookieDeAparencia } from "../servidor/aparencia.ts";

it("guarda apenas as escolhas e recupera os atributos da primeira pintura", () => {
  const cookie = cookieDeAparencia(
    {
      theme: "grafite",
      transparency: false,
      reduce_motion: true,
      version: 7,
    },
    true,
  );
  expect(cookie).toBe(
    "aparencia=grafite.solida.reduzida; Path=/; SameSite=Lax; HttpOnly; Max-Age=31536000; Secure",
  );
  expect(lerCookieDeAparencia("grafite.solida.reduzida")).toEqual({
    theme: "grafite",
    transparency: false,
    reduce_motion: true,
  });
});

it("ignora valores inválidos ou dados adicionais", () => {
  expect(lerCookieDeAparencia("grafite.solida.reduzida.conta")).toBeNull();
  expect(lerCookieDeAparencia("azul.solida.reduzida")).toBeNull();
  expect(cookieDeAparencia({ theme: "azul" }, false)).toBeNull();
});
