import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

function git(raiz: string, argumentos: string[]) {
  const resultado = spawnSync("git", argumentos, { cwd: raiz, encoding: "utf8" });
  if (resultado.status !== 0)
    throw new Error(resultado.stderr.trim() || "Não foi possível ler as mudanças do Git.");
  return resultado.stdout.split("\n").filter(Boolean);
}

export function listarModulosTocados(raiz: string) {
  const caminhos = new Set([
    ...git(raiz, ["diff", "--name-only", "HEAD"]),
    ...git(raiz, ["ls-files", "--others", "--exclude-standard"]),
  ]);
  const nomes = new Set<string>();
  for (const caminho of caminhos) {
    const modulo = /^modules\/([a-z][a-z0-9-]*)\//.exec(caminho)?.[1];
    if (modulo) nomes.add(modulo);
  }
  return [...nomes].sort();
}

export function relatorioDeModulos(modulos: readonly string[]) {
  if (modulos.length === 0) return "Módulos tocados: nenhum.";
  const lista = modulos.join(", ");
  return modulos.length >= 3
    ? `Módulos tocados (${modulos.length}): ${lista}. Qual é o motivo para mudar tantas áreas? Registre-o na revisão; a verificação continua.`
    : `Módulos tocados (${modulos.length}): ${lista}.`;
}

function main() {
  process.stdout.write(`${relatorioDeModulos(listarModulosTocados(process.cwd()))}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
