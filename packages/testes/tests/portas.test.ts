import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { exigirPortasLivres, origemDoRoteiro, portas } from "../portas.ts";

const UMA = "/tmp/andar-um";
const OUTRA = "/tmp/andar-dois";

describe("portas dos roteiros", () => {
  it("são sempre as mesmas na mesma cópia, escrita de um jeito ou de outro", () => {
    expect(portas(UMA)).toEqual(portas(UMA));
    expect(portas(`${UMA}/`)).toEqual(portas(UMA));
    expect(portas(`${UMA}/apps/..`)).toEqual(portas(UMA));
  });

  it("não se repetem entre duas cópias nem entre os servidores de uma", () => {
    const todas = [...Object.values(portas(UMA)), ...Object.values(portas(OUTRA))];
    expect(new Set(todas).size).toBe(todas.length);
  });

  it("ficam numa faixa que o navegador aceita e o sistema não sorteia", () => {
    for (let n = 0; n < 500; n += 1) {
      for (const porta of Object.values(portas(`/tmp/copia-${n}`))) {
        expect(porta).toBeGreaterThanOrEqual(20_000);
        expect(porta).toBeLessThan(49_000);
      }
    }
  });

  it("dão à sessão a origem do servidor do roteiro", () => {
    expect(origemDoRoteiro(UMA)).toBe(`http://localhost:${portas(UMA).roteiroNext}`);
    expect(origemDoRoteiro(UMA)).not.toBe(origemDoRoteiro(OUTRA));
  });

  it("são a única fonte: nenhuma porta escrita à mão nos roteiros", () => {
    for (const arquivo of [
      "apps/web/playwright.roteiro.config.ts",
      "apps/web/playwright.vitrine.config.ts",
      "apps/web/playwright.conheca.config.ts",
      "apps/web/e2e/conheca.spec.ts",
      "apps/mac/playwright.roteiro.config.ts",
      "infra/banco/com-base.ts",
    ]) {
      const codigo = readFileSync(new URL(`../../../${arquivo}`, import.meta.url), "utf8");
      expect(codigo.match(/(:|--port |-p )\d{4,5}\b/g), arquivo).toBeNull();
    }
  });
});

describe("porta ocupada", () => {
  let ocupante: Server | undefined;
  afterEach(() => void ocupante?.close());

  /** Um programa qualquer, numa porta que o sistema escolhe. */
  async function ocupar(host: string) {
    ocupante = createServer();
    await new Promise<void>((pronto) => ocupante?.listen(0, host, pronto));
    const endereco = ocupante.address();
    if (!endereco || typeof endereco === "string") throw new Error("sem porta");
    return endereco.port;
  }

  it.each(["127.0.0.1", "::1"])("é dita com clareza, e o programa em %s segue", async (host) => {
    const porta = await ocupar(host);
    await expect(exigirPortasLivres(porta)).rejects.toThrow(
      new RegExp(`porta ${porta}.*outro programa.*Nada foi encerrado`, "s"),
    );
    expect(ocupante?.listening).toBe(true);
  });

  it("não é reclamada quando está livre", async () => {
    const porta = await ocupar("127.0.0.1");
    await new Promise<void>((pronto) => ocupante?.close(() => pronto()));
    await expect(exigirPortasLivres(porta)).resolves.toBeUndefined();
  });
});
