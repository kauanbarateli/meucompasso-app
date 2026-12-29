import { type Id, identificador } from "./identificadores.ts";
import type { Relogio } from "./relogio.ts";

export interface GeradorDeIds {
  novo(): Id;
}

export interface FontesDoGerador {
  relogio: Relogio;
  /** No aplicativo, `(bytes) => crypto.getRandomValues(bytes)`. */
  preencherComAleatorios(bytes: Uint8Array): void;
}

/** UUID versão 7 (RFC 9562): 48 bits de milissegundos e o resto aleatório. */
export function criarGeradorDeIds({
  relogio,
  preencherComAleatorios,
}: FontesDoGerador): GeradorDeIds {
  return {
    novo() {
      const bytes = new Uint8Array(16);
      preencherComAleatorios(bytes);
      let milissegundos = Date.parse(relogio.agora());
      for (let posicao = 5; posicao >= 0; posicao--) {
        bytes[posicao] = milissegundos % 256;
        milissegundos = Math.floor(milissegundos / 256);
      }
      bytes[6] = 0x70 | ((bytes[6] ?? 0) & 0x0f);
      bytes[8] = 0x80 | ((bytes[8] ?? 0) & 0x3f);
      const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
      return identificador(
        `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`,
      );
    },
  };
}
