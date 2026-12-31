/** A volta depois de entrar só conhece uma lista fechada de nomes. */
import { describe, expect, it } from "vitest";
import { comVolta, destinoDaVolta, nomeDaVolta, voltaPara } from "../servidor/volta.ts";

describe("para onde se volta depois de entrar", () => {
  it("dá nome a cada endereço que o app abre, e o nome leva de volta a ele", () => {
    for (const [endereco, conectar, nome] of [
      ["/ajustes/conexoes", "chave", "chave"],
      ["/ajustes/conexoes", undefined, "conexoes"],
      ["/drive", undefined, "drive"],
      ["/agenda", undefined, "agenda"],
      ["/ajustes/perfil", undefined, "perfil"],
    ] as const) {
      expect(voltaPara(endereco, conectar)).toBe(nome);
      expect(destinoDaVolta(nome)).toBe(conectar ? `${endereco}?conectar=chave` : endereco);
      expect(comVolta("/entrar", nome)).toBe(`/entrar?volta=${nome}`);
    }
  });

  it("não aceita endereço no lugar do nome, nem nome de fora", () => {
    for (const valor of [
      "https://exemplo.invalid",
      "//exemplo.invalid",
      "/agenda",
      "constructor",
      "__proto__",
      "",
      ["agenda"],
      undefined,
      null,
    ]) {
      expect(destinoDaVolta(valor)).toBeNull();
      expect(nomeDaVolta(valor)).toBeNull();
    }
    expect(voltaPara("/tarefas")).toBeNull();
    expect(voltaPara("/drive", "chave")).toBeNull();
    expect(comVolta("/aceite", null)).toBe("/aceite");
  });
});
