import { describe, expect, it } from "vitest";
import { simularDesafio } from "../simulador-desafio.ts";

describe("o desafio simulado", () => {
  const simulador = simularDesafio("segredo-sintetico-para-o-desafio");
  it("aceita a resposta no contexto e dentro do prazo", () => {
    const desafio = simulador.emitir("cadastro:rede-sintetica", 1_000);
    expect(desafio.pergunta).toBeTruthy();
    expect(simulador.conferir("cadastro:rede-sintetica", desafio.token, "8", 1_001)).toBe(true);
    expect(simulador.conferir("cadastro:rede-sintetica", desafio.token, "7", 1_001)).toBe(false);
  });
  it("não aceita troca de contexto, token alterado nem prazo vencido", () => {
    const desafio = simulador.emitir("recuperacao:rede-sintetica", 1_000);
    expect(simulador.conferir("cadastro:rede-sintetica", desafio.token, "8", 1_001)).toBe(false);
    expect(simulador.conferir("recuperacao:rede-sintetica", `${desafio.token}a`, "8", 1_001)).toBe(
      false,
    );
    expect(
      simulador.conferir("recuperacao:rede-sintetica", desafio.token, "8", 1_000 + 301_000),
    ).toBe(false);
  });
});
