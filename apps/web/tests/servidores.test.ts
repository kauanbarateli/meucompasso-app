/**
 * Neste computador, os servidores escutam só no próprio computador. O `next` sem `-H` escuta em
 * todas as interfaces: quem está na mesma rede chegaria ao serviço, com o cadastro aberto.
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const PASTA = new URL("../", import.meta.url);
const arquivos = readdirSync(PASTA).filter(
  (nome) => nome === "package.json" || /^(playwright|vite)[.\w-]*\.config\.ts$/.test(nome),
);
const ler = (nome: string) => readFileSync(new URL(nome, PASTA), "utf8");
const LOCAL = /^(localhost|127\.0\.0\.1|::1)$/;

describe("servidores deste computador", () => {
  const nextos = arquivos.flatMap((nome) =>
    // Só o que é comando: depois de `exec`, de `&&` ou no começo de um script.
    [...ler(nome).matchAll(/(?:exec |&& |": ")(next (?:dev|start)\b[^"`&]*)/g)].map(
      ([, comando]) => [nome, comando],
    ),
  );

  it("são os que a lista alcança", () => {
    expect(nextos.map(([nome]) => nome).sort()).toEqual([
      "package.json",
      "package.json",
      "playwright.conheca.config.ts",
      "playwright.legal.config.ts",
      "playwright.percurso.config.ts",
      "playwright.roteiro.config.ts",
      "playwright.senha-capturas.config.ts",
      "playwright.vitrine.config.ts",
    ]);
  });

  it.each(nextos)("em %s, `%s` diz um endereço local", (_nome, comando) => {
    expect(/ -H (\S+)/.exec(comando ?? "")?.[1]).toMatch(LOCAL);
  });

  // O Vite, sem dizer nada, já escuta só no computador: o que não pode é abrir.
  it.each(arquivos)("%s não abre o Vite para a rede", (nome) => {
    const texto = ler(nome);
    for (const [, host] of texto.matchAll(/--host[ =]+([^\s"`]+)|\bhost:\s*["']([^"']*)["']/g)) {
      expect(host).toMatch(LOCAL);
    }
    expect(texto).not.toMatch(/--host(?![ =]+[\w:.])|\bhost:\s*true|0\.0\.0\.0/);
  });
});
