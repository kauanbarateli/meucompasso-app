/**
 * O segredo de uma conexão, cifrado antes de chegar ao banco, com o número da chave ao lado.
 * Toda leitura e gravação assume o papel `app_secrets` dentro da transação da pessoa e volta
 * ao dela: o papel da pessoa não alcança a tabela.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { Id } from "@app/base/identificadores";
import { sql } from "kysely";
import type { Banco } from "./banco.ts";
import { titulares } from "./lib/limpeza.ts";
import type { Transacao } from "./modulo.ts";

export interface Chaves {
  /** A que cifra o que é gravado agora. */
  atual: number;
  /** As que ainda abrem o que está gravado, a atual incluída. */
  porNumero: ReadonlyMap<number, Buffer>;
}

/** `2:<base64>,1:<base64>`: a primeira é a atual. O erro não repete o que foi informado. */
export function lerChaves(texto: string): Chaves {
  const porNumero = new Map<number, Buffer>();
  for (const parte of texto.split(",")) {
    const [, numero, codigo] = /^\s*([1-9]\d{0,5}):([A-Za-z0-9+/]{43}=)\s*$/.exec(parte) ?? [];
    if (!numero || !codigo || porNumero.has(Number(numero))) {
      throw new Error("Chaves das conexões em formato inválido.");
    }
    porNumero.set(Number(numero), Buffer.from(codigo, "base64"));
  }
  return { atual: porNumero.keys().next().value as number, porNumero };
}

/** Falta a chave, ou a linha não é a que foi cifrada. Não diz qual, nem repete nada. */
export class SegredoIlegivel extends Error {
  constructor() {
    super("Credencial ilegível.");
    this.name = "SegredoIlegivel";
  }
}

const NONCE = 12;
const ETIQUETA = 16;

export interface Segredos {
  guardar(banco: Transacao, titular: Id, id: Id, valor: unknown): Promise<void>;
  /** Nulo quando não há. Lança `SegredoIlegivel` quando há e não abre. */
  ler(banco: Transacao, titular: Id, id: Id): Promise<unknown>;
  apagar(banco: Transacao, titular: Id, id: Id): Promise<void>;
  /**
   * Cifra com a chave atual o que ainda está com outra, uma linha por transação: cortada no
   * meio, retoma de onde parou. `ilegiveis` são as que nenhuma chave à mão abre, e ficam como
   * estão: a chave antiga só sai com os dois números em zero.
   */
  trocarChave(banco: Banco): Promise<{ trocadas: number; ilegiveis: number }>;
}

export function criarSegredos(chaves: Chaves | null): Segredos {
  /** A linha a que a cifra pertence: copiada para outra, não abre. */
  const vinculo = (numero: number, titular: Id, id: Id) =>
    Buffer.from(`segredo/1|${numero}|${titular}|${id}`);

  function cifrar(titular: Id, id: Id, valor: unknown) {
    if (!chaves) throw new SegredoIlegivel();
    const numero = chaves.atual;
    const nonce = randomBytes(NONCE);
    const cifra = createCipheriv("aes-256-gcm", chaves.porNumero.get(numero) as Buffer, nonce);
    cifra.setAAD(vinculo(numero, titular, id));
    const texto = Buffer.concat([cifra.update(JSON.stringify(valor), "utf8"), cifra.final()]);
    return { numero, selado: Buffer.concat([nonce, cifra.getAuthTag(), texto]) };
  }

  function abrir(titular: Id, id: Id, numero: number, selado: Buffer): unknown {
    const chave = chaves?.porNumero.get(numero);
    if (!chave) throw new SegredoIlegivel();
    try {
      const cifra = createDecipheriv("aes-256-gcm", chave, selado.subarray(0, NONCE), {
        authTagLength: ETIQUETA,
      });
      cifra.setAAD(vinculo(numero, titular, id));
      cifra.setAuthTag(selado.subarray(NONCE, NONCE + ETIQUETA));
      const texto = Buffer.concat([cifra.update(selado.subarray(NONCE + ETIQUETA)), cifra.final()]);
      return JSON.parse(texto.toString("utf8"));
    } catch {
      // O erro de dentro pode trazer pedaço do que foi aberto.
      throw new SegredoIlegivel();
    }
  }

  /** Depois de um erro a transação está perdida, e o papel local some com ela. */
  async function noCofre<T>(banco: Transacao, trabalho: () => Promise<T>): Promise<T> {
    await sql`SET LOCAL ROLE app_secrets`.execute(banco);
    const resultado = await trabalho();
    await sql`SET LOCAL ROLE app_person`.execute(banco);
    return resultado;
  }

  const onde = (titular: Id, id: Id) => sql`owner_id = ${titular} AND id = ${id}`;
  const tabela = sql`connection_private.connection_secrets`;

  const lerLinha = (banco: Transacao, titular: Id, id: Id) =>
    noCofre(banco, async () => {
      const { rows } = await sql<{ key_number: number; sealed: Buffer }>`
        SELECT key_number, sealed FROM ${tabela} WHERE ${onde(titular, id)}
      `.execute(banco);
      return rows[0];
    });

  /** Uma linha ainda com outra chave, depois da citada. Nulo: acabou. */
  async function trocarUma(banco: Transacao, titular: Id, depoisDe: Id | null) {
    if (!chaves) throw new SegredoIlegivel();
    return noCofre(banco, async () => {
      const { rows } = await sql<{ id: Id; key_number: number; sealed: Buffer }>`
        SELECT id, key_number, sealed FROM ${tabela}
        WHERE owner_id = ${titular} AND key_number <> ${chaves.atual}
          ${depoisDe ? sql`AND id > ${depoisDe}` : sql``}
        ORDER BY id LIMIT 1 FOR UPDATE
      `.execute(banco);
      const linha = rows[0];
      if (!linha) return null;
      let valor: unknown;
      try {
        valor = abrir(titular, linha.id, linha.key_number, linha.sealed);
      } catch {
        return { id: linha.id, trocada: false };
      }
      const { numero, selado } = cifrar(titular, linha.id, valor);
      await sql`
        UPDATE ${tabela} SET key_number = ${numero}, sealed = ${selado}, version = version + 1
        WHERE ${onde(titular, linha.id)}
      `.execute(banco);
      return { id: linha.id, trocada: true };
    });
  }

  return {
    async guardar(banco, titular, id, valor) {
      const { numero, selado } = cifrar(titular, id, valor);
      await noCofre(banco, () =>
        sql`
          INSERT INTO ${tabela} (owner_id, id, key_number, sealed)
          VALUES (${titular}, ${id}, ${numero}, ${selado})
          ON CONFLICT (owner_id, id) DO UPDATE SET key_number = excluded.key_number,
            sealed = excluded.sealed,
            version = connection_secrets.version + 1
        `.execute(banco),
      );
    },
    async ler(banco, titular, id) {
      const linha = await lerLinha(banco, titular, id);
      return linha ? abrir(titular, id, linha.key_number, linha.sealed) : null;
    },
    async apagar(banco, titular, id) {
      await noCofre(banco, () =>
        sql`DELETE FROM ${tabela} WHERE ${onde(titular, id)}`.execute(banco),
      );
    },
    async trocarChave(banco) {
      let trocadas = 0;
      let ilegiveis = 0;
      for (const titular of await banco.comoExecutor(titulares)) {
        let depoisDe: Id | null = null;
        for (;;) {
          const feita: Awaited<ReturnType<typeof trocarUma>> = await banco.comoPessoa(
            titular,
            (transacao) => trocarUma(transacao, titular, depoisDe),
          );
          if (!feita) break;
          depoisDe = feita.id;
          if (feita.trocada) trocadas += 1;
          else ilegiveis += 1;
        }
      }
      return { trocadas, ilegiveis };
    },
  };
}
