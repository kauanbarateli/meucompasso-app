import { expect, it } from "vitest";
import { ICONES } from "../dominio.ts";
import { estagio, paisagem } from "../lib/cenas.ts";

it("usa só as marcas válidas da semana e deixa uma meta curta pular estágios", () => {
  const semana = (meta: number) => Array.from({ length: meta + 1 }, (_, i) => estagio(i, meta));
  expect(semana(1)).toEqual([0, 3]);
  expect(semana(2)).toEqual([0, 2, 3]);
  expect(semana(7)).toEqual([0, 1, 1, 1, 2, 2, 2, 3]);
  expect(estagio(6, 5)).toBe(3);
});

it.each(ICONES)(
  "a cena de %s é autônoma, com quatro poses por tema e movimento só na mudança",
  (icone) => {
    const poses = new Set<string>();
    for (const grafite of [false, true]) {
      for (const nivel of [0, 1, 2, 3] as const) {
        const src = paisagem(icone, grafite, nivel);
        const svg = decodeURIComponent(src);
        expect(svg).toMatch(/^data:image\/svg\+xml,<svg /);
        expect(svg).not.toMatch(/<animate|<script|<image|href=|url\([^)#]/);
        expect(paisagem(icone, grafite, nivel, { de: nivel, duracao: 260, instante: 1 })).toBe(src);
        poses.add(svg);
      }
      const avanco = decodeURIComponent(
        paisagem(icone, grafite, 3, { de: 0, duracao: 260, instante: 1 }),
      );
      const volta = decodeURIComponent(
        paisagem(icone, grafite, 0, { de: 3, duracao: 180, instante: 2 }),
      );
      expect(avanco).toContain('dur="260ms"');
      expect(volta).toContain('dur="180ms"');
    }
    expect(poses.size).toBe(8);
  },
);
