import type { IModule } from "dependency-cruiser";
import { CODIGO } from "./arquivos.ts";

interface Permissao {
  /** Portas do próprio módulo. */
  proprias: string[];
  /** Pastas de `packages/`. */
  pacotes: string[];
  /** A porta de outro módulo que esta pode usar, quando o mapa permitir. */
  deOutro: string | null;
  /** Módulos do Node e bibliotecas de banco e login. */
  servidor: boolean;
}

/**
 * A tabela de portas do AGENTS.md. Onde ela não cita um caso, ele não é
 * permitido. `lib/` do módulo carrega a permissão da porta que o alcança.
 */
const TABELA: Record<string, Permissao> = {
  "dominio.ts": { proprias: [], pacotes: ["base"], deOutro: "dominio.ts", servidor: false },
  "contrato.ts": { proprias: ["dominio.ts"], pacotes: ["base"], deOutro: null, servidor: false },
  "servidor.ts": {
    proprias: ["dominio.ts", "contrato.ts"],
    pacotes: ["base", "servidor", "conectores"],
    deOutro: "servidor.ts",
    servidor: true,
  },
  "local.ts": {
    proprias: ["dominio.ts", "contrato.ts"],
    pacotes: ["base", "sync"],
    deOutro: "local.ts",
    servidor: false,
  },
  "interface.tsx": {
    proprias: ["dominio.ts", "contrato.ts"],
    pacotes: ["base", "ui", "cliente"],
    deOutro: "interface.tsx",
    servidor: false,
  },
};

const DE_SERVIDOR = /(^|node_modules\/)(pg|kysely|postgres|better-auth|@neondatabase)(\/|$)/;
const NO_MODULO = /^modules\/([^/]+)\/(.+)$/;

/** Na raiz do módulo só há portas; o resto fica em `lib/` ou `tests/`. */
export function conferirAnatomia(arquivos: string[]) {
  return arquivos.flatMap((arquivo) => {
    const dentro = NO_MODULO.exec(arquivo)?.[2];
    if (!dentro || !CODIGO.test(arquivo) || dentro in TABELA || /^(lib|tests)\//.test(dentro)) {
      return [];
    }
    return [{ regra: "fora-da-anatomia", arquivo, alvo: dentro }];
  });
}

export function conferirPortas(modulos: IModule[]) {
  const porArquivo = new Map(modulos.map((modulo) => [modulo.source, modulo]));
  const violacoes = new Map<
    string,
    { regra: string; arquivo: string; alvo: string; detalhe: string }
  >();

  for (const porta of porArquivo.keys()) {
    const [, dono, nome = ""] = NO_MODULO.exec(porta) ?? [];
    const permissao = TABELA[nome];
    if (!permissao) continue;

    const fila = [porta];
    for (const arquivo of fila) {
      for (const dependencia of porArquivo.get(arquivo)?.dependencies ?? []) {
        const alvo = dependencia.resolved;
        const [, modulo, dentro = ""] = NO_MODULO.exec(alvo) ?? [];
        const pacote = /^packages\/([^/]+)\//.exec(alvo)?.[1];
        let permitido: boolean;

        if (dependencia.couldNotResolve) continue;
        if (dependencia.coreModule || alvo.includes("node_modules/")) {
          permitido = permissao.servidor || !(dependencia.coreModule || DE_SERVIDOR.test(alvo));
        } else if (modulo === dono && dentro.startsWith("lib/")) {
          if (!fila.includes(alvo)) fila.push(alvo);
          continue;
        } else if (modulo === dono) {
          permitido = permissao.proprias.includes(dentro);
        } else if (modulo) {
          // O interior de outro módulo já é recusado por lib-privada.
          permitido = dentro.startsWith("lib/") || dentro === permissao.deOutro;
        } else {
          permitido = pacote !== undefined && permissao.pacotes.includes(pacote);
        }

        if (!permitido) {
          violacoes.set(`${arquivo} ${alvo}`, {
            regra: "tabela-de-portas",
            arquivo,
            alvo,
            detalhe: `alcançado a partir de ${nome}`,
          });
        }
      }
    }
  }
  return [...violacoes.values()];
}
