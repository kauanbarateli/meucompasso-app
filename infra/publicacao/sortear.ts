/**
 * Sorteia os segredos de um ambiente. Os valores vão para um arquivo só de quem roda, fora do
 * repositório; a tela mostra só as impressões, que vão para `infra/ambientes`.
 *
 * `node infra/publicacao/sortear.ts --alvo ensaio --saida <arquivo>`
 */
import { randomBytes } from "node:crypto";
import { realpathSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  BYTES_DO_SEGREDO,
  carregarAmbientes,
  impressaoDoSegredo,
  SEGREDO_DAS_CONEXOES,
  SEGREDO_DO_EMAIL,
  SEGREDOS_SORTEADOS,
} from "./alvo.ts";
import { executar } from "./lib/comando.ts";

const RAIZ = realpathSync(fileURLToPath(new URL("../../", import.meta.url)));
const AMBIENTES = fileURLToPath(new URL("../ambientes/", import.meta.url));

function sortear(argumentos: string[]) {
  const { values } = parseArgs({
    args: argumentos,
    options: {
      alvo: { type: "string" },
      saida: { type: "string" },
      ambientes: { type: "string", default: AMBIENTES },
    },
  });
  const ambientes = carregarAmbientes(resolve(values.ambientes));
  const nome = values.alvo ?? "";
  if (!ambientes.has(nome)) {
    throw new Error(`Recusado: escreva --alvo ${[...ambientes.keys()].sort().join(" ou ")}.`);
  }
  if (!values.saida) {
    throw new Error("Recusado: diga em --saida onde gravar os valores. Eles não são mostrados.");
  }
  const saida = resolve(values.saida);
  const pasta = realpathSync(dirname(saida));
  if (!relative(RAIZ, join(pasta, "x")).startsWith("..")) {
    throw new Error("Recusado: o arquivo com os valores fica fora do repositório.");
  }

  const valores = [...SEGREDOS_SORTEADOS, SEGREDO_DO_EMAIL, SEGREDO_DAS_CONEXOES].map((segredo) => {
    // As chaves das conexões são lidas em base64 comum; o resto, na escrita mais curta.
    const escrita = segredo === SEGREDO_DAS_CONEXOES ? "base64" : "base64url";
    return [segredo, randomBytes(BYTES_DO_SEGREDO).toString(escrita)] as const;
  });
  // Com os nomes que o GitHub usa. `wx`: nunca por cima do que existe.
  // O que é trocado por versão nasce como a 1; a impressão é do segredo, sem o número.
  const linhas = valores.map(([segredo, valor]) => {
    const versionado = segredo === SEGREDO_DO_EMAIL || segredo === SEGREDO_DAS_CONEXOES;
    return `${nome.toUpperCase()}_${segredo}=${versionado ? "1:" : ""}${valor}\n`;
  });
  writeFileSync(saida, linhas.join(""), { flag: "wx", mode: 0o600 });
  const impressoesDosSegredos = Object.fromEntries(
    valores.map(([segredo, valor]) => [segredo, impressaoDoSegredo(segredo, nome, valor)]),
  );
  console.log(JSON.stringify({ impressoesDosSegredos }, null, 2));
}

if (import.meta.main) {
  await executar(async () => sortear(process.argv.slice(2)));
}
