import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { listarArquivos } from "../lib/arquivos.ts";

/** As pastas que o Git não acompanha por serem geradas ou de ferramenta. */
const geradas = readFileSync(fileURLToPath(new URL("../../../.gitignore", import.meta.url)), "utf8")
  .split("\n")
  .map((linha) => linha.trim())
  .filter((linha) => linha.endsWith("/") && !linha.startsWith("#"))
  .map((linha) => linha.slice(0, -1));

const raiz = mkdtempSync(join(tmpdir(), "fronteiras-"));
const escrever = (caminho: string) => {
  mkdirSync(dirname(join(raiz, caminho)), { recursive: true });
  writeFileSync(join(raiz, caminho), "");
};

afterAll(() => rmSync(raiz, { recursive: true, force: true }));

describe("os arquivos que a checagem lê", () => {
  it("deixam de fora toda pasta gerada, em qualquer nível", () => {
    expect(geradas, "a lista vem do .gitignore").toContain(".build");
    escrever("apps/mac/pacote/casca.ts");
    for (const pasta of geradas) escrever(`apps/mac/${pasta}/saida.o`);
    // Como o Swift deixa: um atalho para uma pasta, dentro da saída da compilação.
    mkdirSync(join(raiz, "apps/mac/.build/out"), { recursive: true });
    symlinkSync("out", join(raiz, "apps/mac/.build/debug"));

    expect(listarArquivos(raiz)).toEqual(["apps/mac/pacote/casca.ts"]);
  });
});
