/**
 * Registro de exclusões em um arquivo do computador, para o ambiente local de uso: uma linha por
 * anotação, só com identificadores. Só volta depois de a linha estar no disco.
 */
import { open } from "node:fs/promises";
import type { RegistroDeExclusoes } from "./exclusoes.ts";

export function registroDeExclusoesEmArquivo(caminho: string): RegistroDeExclusoes {
  return {
    async registrar(exclusao, quando) {
      const arquivo = await open(caminho, "a", 0o600);
      try {
        await arquivo.write(`${JSON.stringify({ ...exclusao, quando })}\n`);
        await arquivo.sync();
      } finally {
        await arquivo.close();
      }
    },
  };
}
