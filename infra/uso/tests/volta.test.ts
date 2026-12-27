/** A conferência que abre o bloco de volta: lê o registro de exclusões antes de parar o serviço. */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const VOLTA = fileURLToPath(new URL("../volta.ts", import.meta.url));
const ANOTADA = `{"kind":"account","owner_id":"11111111-1111-4111-8111-111111111111","quando":"2026-12-27T12:00:00.000Z"}\n`;

function conferir(registro?: string) {
  const pasta = mkdtempSync(join(tmpdir(), "conferir-"));
  const arquivo = join(pasta, "exclusoes", "exclusoes.jsonl");
  if (registro !== undefined) {
    mkdirSync(join(pasta, "exclusoes"));
    writeFileSync(arquivo, registro);
  }
  const saida = spawnSync(process.execPath, [VOLTA, "--conferir", pasta], { encoding: "utf8" });
  return { ...saida, arquivo };
}

it("passa sem banco quando o registro se lê, ou ainda não existe", () => {
  expect(conferir().status).toBe(0);
  const lido = conferir(ANOTADA);
  expect(lido.status).toBe(0);
  expect(lido.stdout).toContain("1 anotaç");
});

it("sai com erro, diz a linha e o que fazer, e não repete o que está nela", () => {
  // Cortada no meio: o que sobrou dela não pode aparecer na tela.
  const registro = `${ANOTADA}{"kind":"account","owner_id":"trecho-sintetico`;
  const saida = conferir(registro);
  expect(saida.status).toBe(1);
  expect(saida.stderr).toContain("linha 2");
  expect(saida.stderr).toContain("pnpm uso:subir");
  expect(saida.stderr).toContain("app_volta");
  expect(`${saida.stdout}${saida.stderr}`).not.toContain("trecho-sintetico");
  expect(readFileSync(saida.arquivo, "utf8")).toBe(registro);
});
