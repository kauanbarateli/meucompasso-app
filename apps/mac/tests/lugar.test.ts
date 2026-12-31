// @vitest-environment node
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { exigirPastaDeEnsaio, pastaDoEnsaio } from "./lugar.ts";

describe("onde um ensaio pode instalar", () => {
  it.each([
    join(homedir(), "Applications"),
    join(homedir(), "Applications", "dentro"),
    join(homedir(), "Library/Application Support"),
    "/Applications",
    tmpdir(),
    realpathSync(tmpdir()),
  ])("recusa %s", (caminho) => {
    expect(() => exigirPastaDeEnsaio(caminho)).toThrow(/só instala em pasta temporária/);
  });

  it("aceita pasta temporária, e dá sempre a mesma ao mesmo ensaio", () => {
    expect(exigirPastaDeEnsaio(join(tmpdir(), "x", "Aplicativos"))).toContain("Aplicativos");
    expect(pastaDoEnsaio("um")).toBe(pastaDoEnsaio("um"));
    expect(pastaDoEnsaio("um")).not.toBe(pastaDoEnsaio("dois"));
  });

  it("todo ensaio que instala de verdade passa por aqui", () => {
    const pasta = new URL("./", import.meta.url);
    const ensaios = readdirSync(pasta).filter((nome) => nome.endsWith("-real.test.ts"));

    expect(ensaios.length).toBeGreaterThanOrEqual(2);
    for (const nome of ensaios) {
      const codigo = readFileSync(new URL(nome, pasta), "utf8");
      expect(codigo, nome).toContain('from "./lugar.ts"');
      expect(codigo, nome).toContain("exigirPastaDeEnsaio(");
    }
  });
});
