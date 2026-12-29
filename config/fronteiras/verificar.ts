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
  const contas = new Map<string, Map<string, number>>();
  for (const { regra, arquivo, alvo } of violacoes) {
    const chave = `${regra} ${arquivo}`;
    const alvos = contas.get(chave) ?? new Map<string, number>();
    alvos.set(alvo, (alvos.get(alvo) ?? 0) + 1);
    contas.set(chave, alvos);
  }
  console.error(`✖ total ${violacoes.length} em ${contas.size}`);
  for (const [chave, alvos] of contas) {
    const soma = [...alvos.values()].reduce((a, b) => a + b, 0);
    console.error(`✖ ${soma}x ${chave}`);
  }
  for (const [chave, alvos] of contas) {
    let linha = `✖ ${chave.split("/").pop()} `;
    for (const [a, n] of alvos) {
      const item = `${a}${n > 1 ? ` (${n}x)` : ""}; `;
      if (linha.length + item.length > 230) {
        console.error(linha);
        linha = "✖ … ";
      }
      linha += item;
    }
    console.error(linha);
  }
  if (violacoes.length) {
    console.error(`\n${violacoes.length} violação(ões) de fronteira.`);
    process.exitCode = 1;
  } else {
    console.log("Fronteiras: nenhuma violação.");
  }
}
