/**
 * Gera as listas da conta e do Cofre a partir do pacote npm instalado como
 * dependência de desenvolvimento. Rode `pnpm senhas:gerar` depois de atualizar o pacote.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { dictionary } from "@zxcvbn-ts/language-common";
import { SENHA } from "../../modules/conta/dominio.ts";

export const DESTINO = new URL("../../modules/conta/lib/senhas-vazadas.ts", import.meta.url);
export const DESTINO_LONGAS = new URL(
  "../../packages/base/senhas-longas-conhecidas.ts",
  import.meta.url,
);

/** Não é senha de ninguém: se aparecer no que vai ao navegador, a lista vazou para lá. */
const SENTINELA = "sentinela-da-lista-de-senhas-que-fica-no-servidor";

const PACOTE = "@zxcvbn-ts/language-common";
const exigir = createRequire(import.meta.url);
/** A pasta do pacote, a partir da entrada que ele publica em `dist/`. */
const pasta = new URL("../", pathToFileURL(exigir.resolve(PACOTE)));
const ler = (base: URL, nome: string) => readFileSync(new URL(nome, base), "utf8").trimEnd();

/**
 * O pacote declara MIT e não traz o texto; o pacote irmão, do mesmo repositório e do qual ele
 * depende, traz. Os avisos dos dados vêm do próprio pacote, inteiros.
 */
function avisos() {
  const irmao = createRequire(new URL("package.json", pasta)).resolve(
    "@zxcvbn-ts/dictionary-compression/decompress",
  );
  return [
    [
      "LICENSE (MIT), de @zxcvbn-ts/dictionary-compression",
      ler(new URL("../", pathToFileURL(irmao)), "LICENSE"),
    ],
    ["NOTICE.md", ler(pasta, "NOTICE.md")],
    ["THIRD_PARTY_LICENSES.md", ler(pasta, "THIRD_PARTY_LICENSES.md")],
  ] as const;
}

function gerarLista({
  minimo,
  maximo,
  nome,
  uso,
  prefixo,
}: {
  minimo: number;
  maximo: number;
  nome: string;
  uso: string;
  prefixo: readonly string[];
}): string {
  const { version, license } = JSON.parse(ler(pasta, "package.json"));
  // Menor que o mínimo já é recusada pelo tamanho: não precisa ocupar o arquivo.
  const senhas = new Set(
    dictionary["passwords-common"]
      .map((senha) => String(senha).toLowerCase())
      .filter((senha) => [...senha].length >= minimo && senha.length <= maximo),
  );
  const lista = [...prefixo, ...senhas].join("\n");
  if (/[`\\]|\$\{/.test(lista)) throw new Error("A lista tem caractere que não cabe no modelo.");
  const notas = avisos()
    .map(([nome, texto]) => ` * ── ${nome} ──\n${texto.replaceAll("*/", "*\\/")}`)
    .join("\n\n")
    .split("\n")
    .map((linha) => (linha.startsWith(" * ──") ? linha : ` * ${linha}`.trimEnd()))
    .join("\n");
  return `/**
 * ARQUIVO GERADO por \`pnpm senhas:gerar\` (infra/senhas/gerar.ts). Não edite.
 *
 * Origem: ${PACOTE} ${version} (${license}), dicionário "passwords-common".
 * Filtro: de ${minimo} a ${maximo} caracteres, em minúsculas, sem repetição: ${senhas.size} senhas.
 * ${uso}
 *
${notas}
 */
export const ${nome}: ReadonlySet<string> = new Set(
  \`${lista}\`.split("\\n"),
);
`;
}

export function gerar(): string {
  return gerarLista({
    ...SENHA,
    nome: "SENHAS_VAZADAS",
    uso: "Só o servidor importa este arquivo.",
    prefixo: [SENTINELA],
  });
}

export function gerarLongas(): string {
  return gerarLista({
    minimo: 15,
    maximo: SENHA.maximo,
    nome: "SENHAS_LONGAS_CONHECIDAS",
    uso: "Recorte do dicionário usado na configuração local do Cofre.",
    prefixo: [],
  });
}

if (process.argv[1] === import.meta.filename) {
  const completas = gerar();
  const longas = gerarLongas();
  writeFileSync(DESTINO, completas);
  writeFileSync(DESTINO_LONGAS, longas);
}
