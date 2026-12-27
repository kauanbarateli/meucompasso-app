import { existsSync } from "node:fs";
import { join } from "node:path";
import { CODIGO, ler } from "./arquivos.ts";

const WORKSPACE = "pnpm-workspace.yaml";
const AREAS = /^(apps|modules|packages)\//;

/** Os globs listados em `packages:`, um por linha. */
function globsDoWorkspace(yaml: string): string[] {
  const bloco = /^packages:[ \t]*\n((?:[ \t]+.*\n?|\s*\n|#.*\n)*)/m.exec(yaml)?.[1] ?? "";
  return [...bloco.matchAll(/^[ \t]+-[ \t]*["']?([^"'#\s]+)/gm)].map((linha) => linha[1] ?? "");
}

function comoExpressao(glob: string): RegExp {
  const corpo = glob
    .split(/(\*\*|\*)/)
    .map((parte) => {
      if (parte === "**") return ".*";
      if (parte === "*") return "[^/]*";
      return parte.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("");
  return new RegExp(`^${corpo}$`);
}

/** Pasta com código em apps, modules ou packages precisa ser um pacote do workspace. */
export function conferirWorkspace(raiz: string, arquivos: string[]) {
  if (!existsSync(join(raiz, WORKSPACE))) return [];
  const globs = globsDoWorkspace(ler(raiz, WORKSPACE));
  const casa = (pasta: string, negado: boolean) =>
    globs
      .filter((glob) => glob.startsWith("!") === negado)
      .some((glob) => comoExpressao(glob.replace(/^!/, "")).test(pasta));
  const pacotes = new Set(
    arquivos
      .filter((arquivo) => arquivo.endsWith("/package.json"))
      .map((arquivo) => arquivo.slice(0, -"/package.json".length)),
  );

  const faltas = new Map<string, string>();
  for (const arquivo of arquivos) {
    if (!AREAS.test(arquivo) || !CODIGO.test(arquivo)) continue;
    const partes = arquivo.split("/").slice(0, -1);
    const acima = partes.map((_, posicao) => partes.slice(0, partes.length - posicao).join("/"));
    const pacote = acima.find((pasta) => pacotes.has(pasta));
    if (!pacote) faltas.set(partes.slice(0, 2).join("/"), "sem package.json");
    else if (!casa(pacote, false) || casa(pacote, true)) {
      faltas.set(pacote, `fora do ${WORKSPACE}`);
    }
  }
  return [...faltas].map(([arquivo, alvo]) => ({ regra: "fora-do-workspace", arquivo, alvo }));
}
