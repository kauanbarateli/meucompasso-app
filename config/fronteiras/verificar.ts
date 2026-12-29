import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { conferirApelidos } from "./lib/apelidos.ts";
import { listarArquivos } from "./lib/arquivos.ts";
import { conferirCofre } from "./lib/cofre.ts";
import { conferirConsultasLocais } from "./lib/consultas-locais.ts";
import { conferirContratos } from "./lib/contratos.ts";
import { analisarImports } from "./lib/imports.ts";
import { conferirMapa } from "./lib/mapa.ts";
import { conferirMarcaDeCliente } from "./lib/marca-de-cliente.ts";
import { conferirNome } from "./lib/nome.ts";
import { conferirAnatomia, conferirPortas } from "./lib/portas.ts";
import { conferirSintaxe } from "./lib/pureza.ts";
import { MOTIVOS, type Regra } from "./lib/regras.ts";
import { conferirTokensVisuais } from "./lib/tokens-visuais.ts";
import { conferirWorkspace } from "./lib/workspace.ts";

export const REGRAS = Object.keys(MOTIVOS) as Regra[];

export interface Violacao {
  regra: string;
  /** Caminho relativo à raiz verificada. */
  arquivo: string;
  /** O import, o trecho ou o motivo que viola a regra. */
  alvo: string;
  detalhe?: string;
}

export async function verificarFronteiras(caminho: string): Promise<Violacao[]> {
  // Com a raiz atrás de um link, o que o import resolve cairia "fora" dela.
  const raiz = realpathSync(caminho);
  const tudo = listarArquivos(raiz);
  // docs/ é documentação: só a regra do nome olha o código que estiver lá.
  const arquivos = tudo.filter((arquivo) => !arquivo.startsWith("docs/"));
  const { modulos, violacoes } = await analisarImports(raiz, arquivos);
  return [
    ...violacoes,
    ...conferirMapa(raiz, modulos),
    ...conferirAnatomia(arquivos),
    ...conferirMarcaDeCliente(raiz, arquivos),
    ...conferirPortas(modulos),
    ...conferirSintaxe(raiz, arquivos, modulos),
    ...conferirWorkspace(raiz, arquivos),
    ...conferirApelidos(raiz, arquivos),
    ...conferirTokensVisuais(raiz, arquivos),
    ...conferirNome(raiz, tudo),
    ...conferirContratos(raiz, arquivos),
    ...conferirCofre(raiz, arquivos),
    ...conferirConsultasLocais(raiz),
  ];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const raiz = resolve(process.argv[2] ?? fileURLToPath(new URL("../../", import.meta.url)));
  const violacoes = await verificarFronteiras(raiz);
  const contas = new Map<string, number>();
  for (const { regra, arquivo, alvo } of violacoes) {
    const chave = `${regra}: ${arquivo} → ${alvo}`;
    contas.set(chave, (contas.get(chave) ?? 0) + 1);
  }
  for (const [chave, vezes] of contas) console.error(`✖ ${vezes}x ${chave}`);
  for (const n of [1, 2]) console.error(`total ${n}: ${violacoes.length}`);
  if (violacoes.length) {
    console.error(`\n${violacoes.length} violação(ões) de fronteira.`);
    process.exitCode = 1;
  } else {
    console.log("Fronteiras: nenhuma violação.");
  }
}
