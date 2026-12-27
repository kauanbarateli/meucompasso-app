/**
 * A chave das versões e a lista assinada que o app lê. Roda na máquina de quem publica, fora do
 * app. A chave privada nunca fica dentro do repositório.
 *
 *   node infra/versoes/publicar.ts chave <arquivo.pem>
 *   CHAVE_PRIVADA_DAS_VERSOES=<arquivo.pem> \
 *     node infra/versoes/publicar.ts lista <pedido.json> <lista.json>
 *
 * O pedido: {"estavel": {"pacote", "versao", "compilacao", "url", "sistemaMinimo"}, "teste": …,
 * "serie": opcional}. Retirar uma versão é publicar de novo apontando a anterior.
 */
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
  sign,
} from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export interface Entrada {
  pacote: string;
  versao: string;
  compilacao: number;
  url: string;
  sistemaMinimo: string;
}

export interface Pedido {
  estavel: Entrada;
  teste?: Entrada;
  serie?: number;
}

export function foraDoRepositorio(caminho: string) {
  const completo = resolve(caminho);
  if (completo === RAIZ || completo.startsWith(RAIZ + sep)) {
    throw new Error("A chave privada não pode ficar dentro do repositório.");
  }
  return completo;
}

/** Os 32 bytes da chave pública, em base64: é o que a compilação recebe. */
export function chavePublica(privada: KeyObject) {
  const { x } = createPublicKey(privada).export({ format: "jwk" });
  return Buffer.from(x ?? "", "base64url").toString("base64");
}

function descrever(entrada: Entrada, privada: KeyObject) {
  if (!/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(entrada.versao))
    throw new Error("Versão fora do formato.");
  if (!Number.isSafeInteger(entrada.compilacao) || entrada.compilacao < 0) {
    throw new Error("Compilação fora do formato.");
  }
  if (new URL(entrada.url).protocol !== "https:")
    throw new Error("O pacote só é servido em HTTPS.");
  const bytes = readFileSync(entrada.pacote);
  return {
    versao: entrada.versao,
    compilacao: entrada.compilacao,
    url: entrada.url,
    tamanho: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    assinatura: sign(null, bytes, privada).toString("base64"),
    sistemaMinimo: entrada.sistemaMinimo,
  };
}

/** O envelope `{lista, assinatura}`, com a assinatura sobre os bytes da lista. */
export function montarLista(pedido: Pedido, privada: KeyObject) {
  const lista = Buffer.from(
    JSON.stringify({
      formato: 1,
      // Só cresce: o app recusa uma lista mais velha que a última que aceitou.
      serie: pedido.serie ?? Math.floor(Date.now() / 1000),
      estavel: descrever(pedido.estavel, privada),
      ...(pedido.teste && { teste: descrever(pedido.teste, privada) }),
    }),
  );
  return JSON.stringify({
    lista: lista.toString("base64"),
    assinatura: sign(null, lista, privada).toString("base64"),
  });
}

function principal([comando, primeiro, segundo]: string[]) {
  if (comando === "chave" && primeiro) {
    const { privateKey } = generateKeyPairSync("ed25519");
    const pem = privateKey.export({ format: "pem", type: "pkcs8" });
    // `wx`: uma chave que já existe nunca é sobrescrita.
    writeFileSync(foraDoRepositorio(primeiro), pem, { flag: "wx", mode: 0o600 });
    console.log(chavePublica(privateKey));
    return;
  }
  const arquivo = process.env.CHAVE_PRIVADA_DAS_VERSOES;
  if (comando === "lista" && primeiro && segundo && arquivo) {
    const privada = createPrivateKey(readFileSync(foraDoRepositorio(arquivo)));
    const pedido = JSON.parse(readFileSync(primeiro, "utf8")) as Pedido;
    writeFileSync(segundo, `${montarLista(pedido, privada)}\n`);
    return;
  }
  console.error(
    "Uso: chave <arquivo.pem> | lista <pedido.json> <lista.json>, com a chave na variável.",
  );
  process.exitCode = 64;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  principal(process.argv.slice(2));
}
