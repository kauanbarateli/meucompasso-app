import { escolhasDoTopo } from "@app/conta/dominio";
import { describe, expect, it } from "vitest";
import { calcularVeu, contrasteSobreVeu, enquadrarCapa, escolherCapa } from "../dominio.ts";

describe("capa do Painel", () => {
  const foto = { image_id: "foto", focus_x: 2500, focus_y: 7500 };

  it("mostra a foto só quando ela foi escolhida e o serviço consegue guardá-la", () => {
    expect(escolherCapa({ choice: "foto_propria", photo: foto, photo_available: true })).toEqual({
      escolha: "foto_propria",
      foto,
    });
    for (const topo of [
      { choice: "foto_propria" as const, photo: foto, photo_available: false },
      { choice: "foto_propria" as const, photo: null, photo_available: true },
    ]) {
      expect(escolherCapa(topo)).toEqual({ escolha: "gravura_1", foto: null });
    }
  });

  it("gravura e sem imagem não mostram a foto guardada", () => {
    for (const choice of escolhasDoTopo.filter((escolha) => escolha !== "foto_propria")) {
      expect(escolherCapa({ choice, photo: foto, photo_available: true })).toEqual({
        escolha: choice,
        foto: null,
      });
    }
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
    "mantém o contraste no tema %s após a quantização do compositor",
    (tema) => {
      for (const pixel of [
        [0, 0, 0],
        [255, 255, 255],
        [35, 108, 190],
      ] as const) {
        const alpha = calcularVeu([pixel], tema);
        const amostra = pixel.map((canal) => {
          const composto = canal * (1 - alpha) + (tema === "claro" ? 255 : 0) * alpha;
          return Math.max(
            0,
            Math.min(255, tema === "claro" ? Math.floor(composto) - 2 : Math.ceil(composto) + 2),
          );
        }) as unknown as readonly [number, number, number];
        expect(contrasteSobreVeu(amostra, tema, 0)).toBeGreaterThanOrEqual(4.5);
      }
    },
  );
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
