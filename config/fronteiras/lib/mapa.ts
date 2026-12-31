import type { IModule } from "dependency-cruiser";
import { lerJson } from "./arquivos.ts";

const MAPA = "config/fronteiras/mapa-de-modulos.json";
/** O apoio serve aos módulos que podem conversar entre si. */
const APOIO = new Set(["conta", "vinculos"]);
const DONO = /^modules\/([^/]+)\//;

export function conferirMapa(raiz: string, modulos: IModule[]) {
  const mapa = lerJson<Record<string, string[]>>(raiz, MAPA, {});
  const violacoes = [];

  for (const modulo of modulos) {
    const de = DONO.exec(modulo.source)?.[1];
    if (!de) continue;
    for (const dependencia of modulo.dependencies) {
      const para = DONO.exec(dependencia.resolved)?.[1];
      if (!para || para === de) continue;
      if (de === "cofre" || para === "cofre") {
        violacoes.push({
          regra: "cofre-isolado",
          arquivo: modulo.source,
          alvo: dependencia.resolved,
        });
        continue;
      }
      const permitido = !APOIO.has(de) && (APOIO.has(para) || mapa[de]?.includes(para));
      if (!permitido) {
        violacoes.push({
          regra: "relacao-fora-do-mapa",
          arquivo: modulo.source,
          alvo: dependencia.resolved,
        });
      }
    }
  }

  for (const [de, destinos] of Object.entries(mapa)) {
    for (const para of destinos) {
      if (de === "cofre" || para === "cofre") {
        violacoes.push({ regra: "cofre-isolado", arquivo: MAPA, alvo: `${de} → ${para}` });
      }
    }
  }

  const ciclo = acharCiclo(mapa);
  if (ciclo) {
    violacoes.push({ regra: "ciclo-no-mapa", arquivo: MAPA, alvo: ciclo.join(" → ") });
  }
  return violacoes;
}

function acharCiclo(mapa: Record<string, string[]>): string[] | null {
  const visitados = new Set<string>();
  const caminho: string[] = [];

  function visitar(modulo: string): string[] | null {
    const posicao = caminho.indexOf(modulo);
    if (posicao >= 0) return [...caminho.slice(posicao), modulo];
    if (visitados.has(modulo)) return null;
    visitados.add(modulo);
    caminho.push(modulo);
    for (const usado of mapa[modulo] ?? []) {
      const ciclo = visitar(usado);
      if (ciclo) return ciclo;
    }
    caminho.pop();
    return null;
  }

  for (const modulo of Object.keys(mapa).sort()) {
    const ciclo = visitar(modulo);
    if (ciclo) return ciclo;
  }
  return null;
}
