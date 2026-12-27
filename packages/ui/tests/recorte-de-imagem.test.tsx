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
  it("mantém a região dentro da imagem com zoom e deslocamento", () => {
    const recorte = calcularRecorte(800, 1200, 1.5, 3, 1, 1);
    expect(recorte.x).toBeGreaterThanOrEqual(0);
    expect(recorte.y).toBeGreaterThanOrEqual(0);
    expect(recorte.x + recorte.width).toBeLessThanOrEqual(1);
    expect(recorte.y + recorte.height).toBeLessThanOrEqual(1);
  });
});
