/** A conferência que abre o bloco de volta: lê o registro de exclusões antes de parar o serviço. */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const VOLTA = fileURLToPath(new URL("../volta.ts", import.meta.url));
const ANOTADA = `{"kind":"account","owner_id":"11111111-1111-4111-8111-111111111111","quando":"2026-12-27T12:00:00.000Z"}\n`;

/** Um ambiente, com a pasta das exclusões que todo `uso:subir` cria. */
function conferir(registro?: string, ambiente: Record<string, string> = {}) {
  const pasta = mkdtempSync(join(tmpdir(), "conferir-"));
  const arquivo = join(pasta, "exclusoes", "exclusoes.jsonl");
  mkdirSync(join(pasta, "exclusoes"));
  if (registro !== undefined) writeFileSync(arquivo, registro);
  return { ...rodar(pasta, ambiente), arquivo };
}

function rodar(pasta: string, ambiente: Record<string, string> = {}) {
  const { USO_PROVA: _, USO_PASTA: __, ...limpo } = process.env;
  return spawnSync(process.execPath, [VOLTA, "--conferir", pasta], {
    env: { ...limpo, ...ambiente },
    encoding: "utf8",
  });
}

it("passa sem banco quando o registro se lê", () => {
  const lido = conferir(ANOTADA);
  expect(lido.status).toBe(0);
  expect(lido.stdout).toContain("1 anotaç");
  expect(lido.stderr).toBe("");
});

it("avisa quando não há registro, sem tratar isso como erro", () => {
  const vazio = conferir();
  expect(vazio.status).toBe(0);
  expect(vazio.stderr).toContain("Não há registro de exclusões em");
  expect(vazio.stderr).toContain(vazio.arquivo);
});

it("sai com erro na pasta que não existe", () => {
  const saida = rodar(join(tmpdir(), "pasta-que-nao-existe", "outra"));
  expect(saida.status).toBe(1);
  expect(saida.stderr).toContain("não existe");
});

it("sai com erro, diz a linha e o que fazer, e não repete o que está nela", () => {
  // Cortada no meio: o que sobrou dela não pode aparecer na tela.
  const registro = `${ANOTADA}{"kind":"account","owner_id":"trecho-sintetico`;
  const saida = conferir(registro);
  expect(saida.status).toBe(1);
  expect(saida.stderr).toContain("linha 2");
  expect(saida.stderr).toContain("começa em { e termina em }");
  expect(saida.stderr).toContain(
    "docker start uso-local-banco-1 && docker exec uso-local-banco-1 dropdb -U postgres app_volta",
  );
  expect(saida.stderr).toContain("pnpm uso:subir");
  expect(`${saida.stdout}${saida.stderr}`).not.toContain("trecho-sintetico");
  expect(readFileSync(saida.arquivo, "utf8")).toBe(registro);
});

it("o nome do contêiner no comando é o do ambiente que roda", () => {
  const pasta = mkdtempSync(join(tmpdir(), "prova-"));
  const saida = conferir("{", { USO_PROVA: "1", USO_PASTA: pasta });
  expect(saida.stderr).toContain("docker exec uso-prova-banco-1 dropdb");
  expect(saida.stderr).not.toContain("uso-local");
});
