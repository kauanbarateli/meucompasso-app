import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { listarModulosTocados, relatorioDeModulos } from "../tocados.ts";

let temporaria = "";
afterEach(() => {
  if (temporaria) rmSync(temporaria, { recursive: true, force: true });
  temporaria = "";
});

describe("módulos tocados", () => {
  it("lista três áreas modificadas e pede o motivo sem bloquear", () => {
    temporaria = mkdtempSync(join(tmpdir(), "modulos-tocados-"));
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: temporaria, stdio: "ignore" });
    git("init", "-q");
    for (const nome of ["agenda", "biblioteca", "tarefas"]) {
      const arquivo = join(temporaria, "modules", nome, "README.md");
      mkdirSync(dirname(arquivo), { recursive: true });
      writeFileSync(arquivo, "base\n");
    }
    git("add", ".");
    git("-c", "user.name=Teste", "-c", "user.email=teste@local", "commit", "-qm", "base");
    for (const nome of ["agenda", "biblioteca", "tarefas"]) {
      writeFileSync(join(temporaria, "modules", nome, "README.md"), "mudou\n");
    }

    const nomes = listarModulosTocados(temporaria);
    const relatorio = relatorioDeModulos(nomes);
    expect(nomes).toEqual(["agenda", "biblioteca", "tarefas"]);
    expect(relatorio).toContain("Qual é o motivo para mudar tantas áreas?");
    expect(relatorio).toContain("a verificação continua");
  });
});
