import { describe, expect, it } from "vitest";
import { calcularRecorte } from "../recorte-de-imagem.tsx";

describe("recorte compartilhado", () => {
  it("calcula uma região quadrada ou larga na mesma imagem", () => {
    const quadrado = calcularRecorte(1200, 800, 1, 1, 0.5, 0.5);
    expect(quadrado.width * 1200).toBeCloseTo(quadrado.height * 800);
    const largo = calcularRecorte(1200, 800, 2, 1, 0.5, 0.5);
    expect(largo.width * 1200).toBeCloseTo(2 * largo.height * 800);
    expect(largo.x + largo.width).toBeLessThanOrEqual(1);
    expect(largo.y + largo.height).toBeLessThanOrEqual(1);
  });
  it("preserva a geometria da foto quadrada e da faixa larga", () => {
    expect(calcularRecorte(1600, 900, 1, 2, 1, 0)).toEqual({
      x: 0.71875,
      y: 0,
      width: 0.28125,
      height: 0.5,
    });
    const faixa = calcularRecorte(1600, 900, 1224 / 198, 1, 0.5, 0.5);
    expect(faixa.x).toBe(0);
    expect(faixa.width).toBe(1);
    expect(faixa.height * 900).toBeCloseTo((1600 * 198) / 1224);
    expect(faixa.y + faixa.height / 2).toBeCloseTo(0.5);
  });
  it("mantém a região dentro da imagem com zoom e deslocamento", () => {
    const recorte = calcularRecorte(800, 1200, 1.5, 3, 1, 1);
    expect(recorte.x).toBeGreaterThanOrEqual(0);
    expect(recorte.y).toBeGreaterThanOrEqual(0);
    expect(recorte.x + recorte.width).toBeLessThanOrEqual(1);
    expect(recorte.y + recorte.height).toBeLessThanOrEqual(1);
  });
});
