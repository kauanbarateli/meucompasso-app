import { describe, expect, it } from "vitest";
import { calcularVeu, contrasteSobreVeu, enquadrarCapa, escolherCapa } from "../dominio.ts";

describe("capa do Painel", () => {
  it("prefere a imagem do perfil, depois a da conta e por fim a paisagem", () => {
    expect(escolherCapa("perfil", "conta")).toEqual({ origem: "perfil", imagem: "perfil" });
    expect(escolherCapa(null, "conta")).toEqual({ origem: "conta", imagem: "conta" });
    expect(escolherCapa(null, null)).toEqual({ origem: "paisagem", imagem: null });
    expect(escolherCapa("perfil", "outra conta").imagem).toBe("perfil");
  });
  it("aplica o mesmo foco à faixa larga e estreita, sem sair da imagem", () => {
    const foco = { x: 0.5, y: 0.5 };
    for (const largura of [1224, 320]) {
      const recorte = enquadrarCapa(1600, 900, largura, 198, foco);
      expect(recorte.x + recorte.largura / 2).toBeCloseTo(800);
      expect(recorte.y + recorte.altura / 2).toBeCloseTo(450);
      expect(recorte.x).toBeGreaterThanOrEqual(0);
      expect(recorte.y).toBeGreaterThanOrEqual(0);
      expect(recorte.x + recorte.largura).toBeLessThanOrEqual(1600);
      expect(recorte.y + recorte.altura).toBeLessThanOrEqual(900);
    }
  });
  it.each(["claro", "grafite"] as const)(
    "assegura contraste para branco, preto e xadrez no tema %s",
    (tema) => {
      const branco = [255, 255, 255] as const;
      const preto = [0, 0, 0] as const;
      for (const amostras of [[branco], [preto], [branco, preto]]) {
        const alpha = calcularVeu(amostras, tema);
        expect(alpha).toBeGreaterThanOrEqual(0);
        expect(alpha).toBeLessThanOrEqual(1);
        for (const pixel of amostras)
          expect(contrasteSobreVeu(pixel, tema, alpha)).toBeGreaterThanOrEqual(4.5);
      }
    },
  );
});
