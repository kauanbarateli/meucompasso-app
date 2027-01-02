/**
 * O destino das cópias: um guarda-volumes por nome, que só recebe conteúdo cifrado. Aqui ele é
 * uma pasta, no lugar do armazenamento de fora que OP-06 vai escolher.
 *
 * A chave não mora no destino: quem levar só a pasta não lê nada. O nome entra na
 * autenticação, então trocar um objeto de lugar é percebido, como um byte alterado.
 * Comprime antes de cifrar, porque depois não comprime mais.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout } from "node:timers/promises";
import { gunzipSync, gzipSync } from "node:zlib";

const MARCA = Buffer.from("RCP2");
const ORIGEM = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CABECALHO = MARCA.length + 12 + 16;

export class ObjetoIlegivel extends Error {
  readonly objeto: string;
  constructor(objeto: string, motivo: "ausente" | "corrompido ou de outra chave") {
    super(`Objeto ${motivo} no destino: ${objeto}`);
    this.objeto = objeto;
  }
}

function autenticacao(nome: string, origem: string | undefined) {
  return Buffer.from(JSON.stringify([nome, origem ?? null]));
}

export function cifrarObjeto(nome: string, conteudo: Buffer, chave: Buffer, origem?: string) {
  const iv = randomBytes(12);
  const cifra = createCipheriv("aes-256-gcm", chave, iv).setAAD(autenticacao(nome, origem));
  const corpo = Buffer.concat([cifra.update(gzipSync(conteudo)), cifra.final()]);
  return Buffer.concat([MARCA, iv, cifra.getAuthTag(), corpo]);
}

export function decifrarObjeto(nome: string, bytes: Buffer, chave: Buffer, origem?: string) {
  try {
    if (!bytes.subarray(0, MARCA.length).equals(MARCA)) throw new Error("Formato inválido.");
    const decifra = createDecipheriv("aes-256-gcm", chave, bytes.subarray(4, 16))
      .setAAD(autenticacao(nome, origem))
      .setAuthTag(bytes.subarray(16, CABECALHO));
    return gunzipSync(Buffer.concat([decifra.update(bytes.subarray(CABECALHO)), decifra.final()]));
  } catch {
    throw new ObjetoIlegivel(nome, "corrompido ou de outra chave");
  }
}

export function caminhoDoObjeto(pasta: string, nome: string) {
  if (!/^[a-z0-9-]+(\/[a-z0-9-]+)*$/.test(nome)) throw new Error("Nome inválido no acervo.");
  return join(pasta, nome);
}

export function gravarCifrado(pasta: string, nome: string, bytes: Buffer, substituir = false) {
  const alvo = caminhoDoObjeto(pasta, nome);
  const diretorio = resolve(dirname(alvo));
  const primeiraPastaNova = mkdirSync(diretorio, { recursive: true });
  const parcial = `${alvo}.${randomBytes(8).toString("hex")}.parcial`;
  try {
    writeFileSync(parcial, bytes, { flag: "wx", flush: true });
    // O link cria um objeto sem sobrescrever. A troca de cabeceira é atômica.
    if (substituir) renameSync(parcial, alvo);
    else linkSync(parcial, alvo);
  } finally {
    rmSync(parcial, { force: true });
  }
  // O conteúdo e as entradas novas dos diretórios precisam sobreviver à queda.
  sincronizarDiretorios(diretorio, primeiraPastaNova);
}

function sincronizarDiretorios(diretorio: string, primeiraPastaNova: string | undefined) {
  const ate = primeiraPastaNova === undefined ? diretorio : dirname(resolve(primeiraPastaNova));
  for (let atual = diretorio; ; atual = dirname(atual)) {
    const fd = openSync(atual, "r");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    if (atual === ate) break;
  }
}

export interface Armazem {
  /** Nunca sobrescreve: cada objeto tem o próprio nome. */
  guardar(nome: string, conteudo: Buffer): void;
  publicarCabeca(lista: "pontos" | "exclusoes", conteudo: Buffer): void;
  identidade(): string | undefined;
  vincularOrigem(id: string): void;
  sobTrava<T>(lista: "pontos" | "exclusoes", acao: () => T | Promise<T>): Promise<T>;
  ler(nome: string): Buffer;
  /** Nomes que começam pelo prefixo, em ordem. */
  listar(prefixo: string): string[];
}

export function criarArmazem({
  pasta,
  chave,
  origem,
}: {
  pasta: string;
  chave: Buffer;
  origem?: string;
}): Armazem {
  if (chave.length !== 32) throw new Error("A chave da cópia tem 32 bytes.");
  function vincularOrigem(id: string) {
    if (!ORIGEM.test(id)) throw new Error("Identidade de origem inválida.");
    if (origem && origem !== id) throw new Error("A cópia pertence a outra origem.");
    origem = id;
  }
  if (origem !== undefined) vincularOrigem(origem);
  function escrever(nome: string, conteudo: Buffer, substituir: boolean) {
    gravarCifrado(pasta, nome, cifrarObjeto(nome, conteudo, chave, origem), substituir);
  }

  async function sobTrava<T>(lista: "pontos" | "exclusoes", acao: () => T | Promise<T>) {
    const diretorio = resolve(pasta);
    const primeiraPastaNova = mkdirSync(diretorio, { recursive: true });
    if (primeiraPastaNova) sincronizarDiretorios(diretorio, primeiraPastaNova);
    // O bloqueio do SQLite é entre processos e cai quando o processo morre.
    const trava = new DatabaseSync(join(pasta, `.trava-${lista}.sqlite`));
    const prazo = performance.now() + 30_000;
    try {
      while (!trava.isTransaction) {
        try {
          trava.exec("BEGIN IMMEDIATE");
        } catch (erro) {
          const ocupada =
            erro && typeof erro === "object" && "errcode" in erro && erro.errcode === 5;
          if (!ocupada || performance.now() >= prazo) {
            throw new Error(`Não foi possível travar a lista de ${lista}.`);
          }
          await setTimeout(25);
        }
      }
      return await acao();
    } finally {
      trava.close();
    }
  }

  return {
    guardar: (nome, conteudo) => escrever(nome, conteudo, false),
    publicarCabeca: (lista, conteudo) => escrever(`cabecas/${lista}`, conteudo, true),
    identidade: () => origem,
    vincularOrigem,
    sobTrava,

    ler(nome) {
      const alvo = caminhoDoObjeto(pasta, nome);
      if (!existsSync(alvo)) throw new ObjetoIlegivel(nome, "ausente");
      return decifrarObjeto(nome, readFileSync(alvo), chave, origem);
    },

    listar(prefixo) {
      if (!existsSync(pasta)) return [];
      return readdirSync(pasta, { recursive: true, encoding: "utf8" })
        .filter(
          (nome) =>
            !nome.startsWith(".trava-") &&
            !nome.endsWith(".parcial") &&
            statSync(join(pasta, nome)).isFile(),
        )
        .map((nome) => relative(pasta, join(pasta, nome)))
        .filter((nome) => nome.startsWith(prefixo))
        .sort();
    },
  };
}
