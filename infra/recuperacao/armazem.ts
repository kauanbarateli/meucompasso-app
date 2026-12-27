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
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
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
  const autenticacao = (nome: string) => Buffer.from(JSON.stringify([nome, origem ?? null]));

  const caminho = (nome: string) => {
    if (!/^[a-z0-9-]+(\/[a-z0-9-]+)*$/.test(nome)) throw new Error(`Nome inválido: ${nome}`);
    return join(pasta, nome);
  };

  function escrever(nome: string, conteudo: Buffer, substituir: boolean) {
    const alvo = caminho(nome);
    const iv = randomBytes(12);
    const cifra = createCipheriv("aes-256-gcm", chave, iv).setAAD(autenticacao(nome));
    const corpo = Buffer.concat([cifra.update(gzipSync(conteudo)), cifra.final()]);
    mkdirSync(dirname(alvo), { recursive: true });
    const parcial = `${alvo}.${randomBytes(8).toString("hex")}.parcial`;
    try {
      writeFileSync(parcial, Buffer.concat([MARCA, iv, cifra.getAuthTag(), corpo]), { flag: "wx" });
      // O link cria o destino sem corrida com outra gravação para o mesmo nome.
      if (substituir) renameSync(parcial, alvo);
      else linkSync(parcial, alvo);
    } finally {
      rmSync(parcial, { force: true });
    }
  }

  async function sobTrava<T>(lista: "pontos" | "exclusoes", acao: () => T | Promise<T>) {
    mkdirSync(pasta, { recursive: true });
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
      const alvo = caminho(nome);
      if (!existsSync(alvo)) throw new ObjetoIlegivel(nome, "ausente");
      const bytes = readFileSync(alvo);
      try {
        if (!bytes.subarray(0, MARCA.length).equals(MARCA)) throw new Error("Formato inválido.");
        const decifra = createDecipheriv("aes-256-gcm", chave, bytes.subarray(4, 16))
          .setAAD(autenticacao(nome))
          .setAuthTag(bytes.subarray(16, CABECALHO));
        return gunzipSync(
          Buffer.concat([decifra.update(bytes.subarray(CABECALHO)), decifra.final()]),
        );
      } catch {
        throw new ObjetoIlegivel(nome, "corrompido ou de outra chave");
      }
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
