/**
 * Registro de exclusões em um arquivo do computador, para o ambiente local de uso: uma linha por
 * anotação, só com identificadores. Só volta depois de a linha estar no disco.
 */
import { open } from "node:fs/promises";
import type { RegistroDeExclusoes } from "./exclusoes.ts";

export function registroDeExclusoesEmArquivo(caminho: string): RegistroDeExclusoes {
  return {
    async registrar(exclusao, quando) {
      const arquivo = await open(caminho, "a+", 0o600);
      try {
        // Uma queda no meio da gravação deixa a linha cortada: esta não se emenda nela.
        const { size } = await arquivo.stat();
        const ultimo = Buffer.from("\n");
        if (size) await arquivo.read(ultimo, 0, 1, size - 1);
        const quebra = ultimo.toString() === "\n" ? "" : "\n";
        const linha = Buffer.from(`${quebra}${JSON.stringify({ ...exclusao, quando })}\n`);
        // Disco cheio grava o que cabe e não dá erro: sem a linha inteira, nada foi anotado.
        const { bytesWritten } = await arquivo.write(linha);
        if (bytesWritten !== linha.length) {
          throw new Error("A anotação da exclusão não coube no disco.");
        }
        await arquivo.sync();
      } finally {
        await arquivo.close();
      }
    },
  };
}
