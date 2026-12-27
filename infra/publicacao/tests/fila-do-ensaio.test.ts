/** A verificação inteira no ensaio: uma vez por versão, e nenhuma versão sem ela. */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { filaDoEnsaio } from "../lib/fila-do-ensaio.ts";

const VERIFICAR = "publicação: verificar";
let pasta: string;
let copia: string;

const git = (...argumentos: string[]) => spawnSync("git", ["-C", copia, ...argumentos]);
const versaoNova = () =>
  git(
    ...["-c", "user.name=E", "-c", "user.email=e@exemplo.invalid"],
    ...["commit", "--quiet", "--allow-empty", "-m", "v"],
  );
beforeEach(() => {
  pasta = mkdtempSync(join(tmpdir(), "fila-do-ensaio-"));
  copia = mkdtempSync(join(tmpdir(), "versao-"));
  git("init", "--quiet");
  versaoNova();
});
afterEach(() => {
  rmSync(pasta, { recursive: true, force: true });
  rmSync(copia, { recursive: true, force: true });
});

const vezes = () => {
  const registro = join(pasta, "rodou");
  return existsSync(registro) ? readFileSync(registro, "utf8").trim().split("\n").length : 0;
};
/** Como a oficina chama: na pasta da cópia, com o comando depois do rótulo. */
function pedir(rotulo: string, { saida = 0, deFora = "" } = {}) {
  const comando = `echo . >> '${join(pasta, "rodou")}'; exit ${saida}`;
  return spawnSync(filaDoEnsaio(pasta, deFora), [rotulo, "--", "sh", "-c", comando], {
    cwd: copia,
    encoding: "utf8",
  });
}

describe("a fila do ensaio", () => {
  it("verifica cada versão uma vez, e a seguinte de novo", () => {
    expect(pedir(VERIFICAR).status).toBe(0);
    const repetida = pedir(VERIFICAR);

    expect(repetida.status).toBe(0);
    expect(repetida.stdout).toContain("já passou neste ensaio");
    expect(vezes()).toBe(1);

    versaoNova();
    pedir(VERIFICAR);
    expect(vezes()).toBe(2);
  });

  it("não guarda verificação que falhou", () => {
    expect(pedir(VERIFICAR, { saida: 3 }).status).toBe(3);

    expect(pedir(VERIFICAR).status).toBe(0);
    expect(vezes()).toBe(2);
  });

  it("os outros passos rodam sempre", () => {
    pedir("publicação: compilar");
    pedir("publicação: compilar");

    expect(vezes()).toBe(2);
  });

  it("com fila na máquina, o que roda passa por ela", () => {
    const fila = join(pasta, "da maquina");
    writeFileSync(fila, `#!/bin/sh\necho "$1" >> "$0.pedidos"\nshift 2\nexec "$@"\n`, {
      mode: 0o700,
    });

    pedir(VERIFICAR, { deFora: fila });
    pedir(VERIFICAR, { deFora: fila });

    expect(readFileSync(`${fila}.pedidos`, "utf8").trim()).toBe(VERIFICAR);
    expect(vezes()).toBe(1);
  });
});
