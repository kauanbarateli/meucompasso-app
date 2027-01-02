import { describe, expect, it } from "vitest";
import { recusaDaReferencia, referenciaEscrita } from "../lib/referencia.ts";

const nada = { chapter: null, page: null, season: null, episode: null };
const livro = { kind: "book" as const, page_count: 240, season_episodes: null };
const serie = { kind: "series" as const, page_count: null, season_episodes: [8, null] };
const filme = { kind: "film" as const, page_count: null, season_episodes: null };

describe("posição da nota na obra", () => {
  it("aceita o que cabe em cada tipo, e nada é obrigatório", () => {
    for (const obra of [livro, serie, filme]) expect(recusaDaReferencia(obra, nada)).toBeNull();
    expect(recusaDaReferencia(livro, { ...nada, chapter: 4, page: 240 })).toBeNull();
    expect(recusaDaReferencia(serie, { ...nada, season: 1, episode: 8 })).toBeNull();
    // Temporada sem total conhecido aceita qualquer episódio.
    expect(recusaDaReferencia(serie, { ...nada, season: 2, episode: 40 })).toBeNull();
  });

  it("recusa a medida de outro tipo e o que passa do cadastrado", () => {
    for (const [obra, posicao] of [
      [livro, { season: 1 }],
      [livro, { page: 241 }],
      [serie, { page: 1 }],
      [serie, { season: 3 }],
      [serie, { season: 1, episode: 9 }],
      [serie, { episode: 2 }],
      [filme, { chapter: 1 }],
    ] as const) {
      expect(
        recusaDaReferencia(obra, { ...nada, ...posicao }),
        JSON.stringify(posicao),
      ).not.toBeNull();
    }
  });

  it("escreve a posição por extenso, e nada quando não há", () => {
    expect(referenciaEscrita({ ...nada, chapter: 4, page: 84 })).toBe("Capítulo 4 · Página 84");
    expect(referenciaEscrita({ ...nada, season: 2, episode: 4 })).toBe("Temporada 2 · Episódio 4");
    expect(referenciaEscrita(nada)).toBeNull();
  });
});
