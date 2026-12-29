/**
 * A folga da verificação que a publicação roda: alarga o prazo, repete o que falhou e não deixa
 * passar o que falha sempre. Só a publicação a liga.
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { oficina } from "../lib/oficina.ts";

const RAIZ = fileURLToPath(new URL("../../../", import.meta.url));
let pasta: string;

beforeAll(() => {
  pasta = realpathSync(mkdtempSync(join(tmpdir(), "folga-")));
  const testes = join(pasta, "infra/publicacao/tests");
  mkdirSync(testes, { recursive: true });
  symlinkSync(join(RAIZ, "node_modules"), join(pasta, "node_modules"));
  writeFileSync(join(pasta, "package.json"), '{ "type": "module" }\n');
  const caso = (nome: string, corpo: string) =>
    writeFileSync(
      join(testes, `${nome}.test.ts`),
      `import { expect, it } from "vitest";\n${corpo}\n`,
    );
  // Prazo escrito no próprio teste, menor do que ele leva: só a folga o salva.
  caso("lento", 'it("lento", () => new Promise((r) => setTimeout(r, 1500)), 500);');
  caso("instavel", 'let vez = 0;\nit("instável", () => { expect(++vez).toBeGreaterThan(1); });');
  caso("sempre", 'it("sempre falha", () => { expect(1).toBe(2); });');
});

afterAll(() => rmSync(pasta, { recursive: true, force: true }));

function rodar(caso: string, folga: "1" | "") {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([nome]) => !nome.startsWith("VITEST")),
  );
  return spawnSync(
    process.execPath,
    [
      join(RAIZ, "node_modules/vitest/vitest.mjs"),
      "run",
      ...["--config", join(RAIZ, "vitest.config.ts"), "--root", pasta, "--project", "unidade"],
      `${caso}.test`,
    ],
    { cwd: pasta, encoding: "utf8", env: { ...env, VERIFICAR_COM_FOLGA: folga } },
  );
}

it("o prazo escrito no teste também cresce, e só com a folga", () => {
  expect(rodar("lento", "").status).not.toBe(0);
  expect(rodar("lento", "1").status).toBe(0);
}, 120_000);

it("o que passa na segunda vez passa e é listado; o que falha sempre derruba", () => {
  const instavel = rodar("instavel", "1");
  expect(instavel.status).toBe(0);
  expect(instavel.stdout).toContain("Passaram só na repetição (1)");
  expect(instavel.stdout).toContain("instável (vez 2)");
  expect(rodar("instavel", "").status).not.toBe(0);
  expect(rodar("sempre", "1").status).not.toBe(0);
}, 120_000);

it("só o passo de verificar do publicador liga a folga", async () => {
  // A nova tentativa começa do zero.
  rmSync(join(pasta, "visto"), { force: true });
  const fila = join(pasta, "fila.sh");
  writeFileSync(
    fila,
    `#!/bin/sh\necho "$1|\${VERIFICAR_COM_FOLGA:-sem}" >> "$(dirname "$0")/visto"\n`,
  );
  chmodSync(fila, 0o755);
  vi.stubEnv("PUBLICACAO_FILA", fila);
  vi.stubEnv("VEZ_ATIVA", "");
  vi.stubEnv("VERIFICAR_COM_FOLGA", "");
  try {
    const publicador = oficina({ repositorio: pasta, copias: pasta });
    await publicador.verificar(pasta);
    await publicador.compilar(pasta);
  } finally {
    vi.unstubAllEnvs();
  }
  expect(readFileSync(join(pasta, "visto"), "utf8").trim().split("\n")).toEqual([
    "publicação: verificar|1",
    "publicação: compilar|sem",
  ]);
  // O fluxo do GitHub é conferido em `workflows.test.ts`.
  expect(readFileSync(join(RAIZ, "package.json"), "utf8")).not.toContain("VERIFICAR_COM_FOLGA");
});
