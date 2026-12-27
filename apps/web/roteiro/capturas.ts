import type { Page } from "@playwright/test";
import { expect } from "./casca.ts";

/** Na captura do Linux, variaram 8 de 460.800 pixels, em até 1 nível de cor. */
export async function conferirPixelsDaCaptura(
  page: Page,
  atual: Buffer,
  referencia: Buffer,
  contexto: string,
  deltaMaximo = 1,
) {
  const medidas = await page.evaluate(
    async ({ atual, referencia }) => {
      async function pixels(base64: string) {
        const imagem = new Image();
        imagem.src = `data:image/png;base64,${base64}`;
        await imagem.decode();
        const canvas = document.createElement("canvas");
        canvas.width = imagem.naturalWidth;
        canvas.height = imagem.naturalHeight;
        const contexto = canvas.getContext("2d");
        if (!contexto) throw new Error("A captura precisa de um canvas 2D.");
        contexto.drawImage(imagem, 0, 0);
        return contexto.getImageData(0, 0, canvas.width, canvas.height);
      }

      const [a, b] = await Promise.all([pixels(atual), pixels(referencia)]);
      const dimensoes = { atual: [a.width, a.height], referencia: [b.width, b.height] };
      let diferentes = 0;
      let maiorDelta = 0;
      let alfaDiferente = 0;
      if (a.width === b.width && a.height === b.height) {
        for (let i = 0; i < a.data.length; i += 4) {
          let delta = 0;
          for (let canal = i; canal < i + 3; canal++) {
            delta = Math.max(delta, Math.abs((a.data[canal] ?? 0) - (b.data[canal] ?? 0)));
          }
          if (delta > 0) diferentes += 1;
          maiorDelta = Math.max(maiorDelta, delta);
          if (a.data[i + 3] !== b.data[i + 3]) alfaDiferente += 1;
        }
      }
      return { dimensoes, diferentes, maiorDelta, alfaDiferente };
    },
    { atual: atual.toString("base64"), referencia: referencia.toString("base64") },
  );

  const diagnostico = `${contexto}: ${JSON.stringify(medidas)}`;
  expect(medidas.dimensoes.atual, diagnostico).toEqual(medidas.dimensoes.referencia);
  expect(medidas.alfaDiferente, diagnostico).toBe(0);
  expect(medidas.maiorDelta, diagnostico).toBeLessThanOrEqual(deltaMaximo);
  expect(medidas.diferentes, diagnostico).toBeLessThanOrEqual(8);
}
