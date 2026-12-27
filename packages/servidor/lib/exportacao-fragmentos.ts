import { createReadStream } from "node:fs";
import { type FileHandle, open, stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { escreverEntrada, FIM_DO_TAR, tamanhoDaEntrada } from "./exportacao-tar.ts";

export async function arquivoDeEnvio(caminho: string) {
  const { size } = await stat(caminho);
  return {
    tamanho: size,
    bytes: Readable.toWeb(createReadStream(caminho), {
      strategy: { highWaterMark: 64 * 1024, size: (bloco: Uint8Array) => bloco.byteLength },
    }) as ReadableStream<Uint8Array>,
  };
}

/** Fragmentos só terminam na fronteira entre entradas. A entrega junta os já confirmados. */
export class FragmentosDeTar {
  private arquivo?: FileHandle;
  private tamanho = 0;
  private total = 0;
  private readonly pasta: string;
  private readonly limite: number;

  constructor(pasta: string, limite: number) {
    this.pasta = pasta;
    this.limite = limite;
  }

  async fechar() {
    const arquivo = this.arquivo;
    delete this.arquivo;
    await arquivo?.close();
    return this.total;
  }

  get limiteDaEntrada() {
    return this.limite - 512;
  }

  caminho(posicao: number) {
    return join(this.pasta, String(posicao));
  }

  async entrada(
    nome: string,
    tamanho: number,
    bytes: Iterable<Uint8Array> | AsyncIterable<Uint8Array>,
  ) {
    const espaco = tamanhoDaEntrada(tamanho);
    if (espaco > this.limite) throw new Error("Entrada acima do limite da parte.");
    if (this.tamanho + espaco > this.limite) await this.fechar();
    if (!this.arquivo) {
      this.arquivo = await open(this.caminho(++this.total), "wx", 0o600);
      this.tamanho = 0;
    }
    await escreverEntrada(this.arquivo, nome, tamanho, bytes);
    this.tamanho += espaco;
  }

  async texto(nome: string, texto: string) {
    const bytes = Buffer.from(texto, "utf8");
    await this.entrada(nome, bytes.length, [bytes]);
  }
}

export const reservarFimDoTar = (limite: number) => limite - FIM_DO_TAR.length;
