/** A linha de comando do ensaio, até onde ela não sobe contêiner nenhum. */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ENSAIO = fileURLToPath(new URL("../ensaio.ts", import.meta.url));
const rodar = (...argumentos: string[]) =>
  spawnSync(process.execPath, [ENSAIO, ...argumentos], { encoding: "utf8", timeout: 30_000 });

describe("o fluxo de publicação que o ensaio segue", () => {
  // Faltando o arquivo, o ensaio inteiro só cairia na última etapa, depois de publicar tudo.
  it.each([
    ["no ensaio inteiro", []],
    ["na etapa que o lê", ["--etapa", "workflow"]],
  ])("apontado para um arquivo que não existe, para na largada: %s", (_onde, etapa) => {
    const saida = rodar(...etapa, "--fluxo", "provas/nao-existe.yml");

    expect(saida.status).not.toBe(0);
    expect(saida.stderr).toContain("Não achei o fluxo de publicação em provas/nao-existe.yml");
  });
});
