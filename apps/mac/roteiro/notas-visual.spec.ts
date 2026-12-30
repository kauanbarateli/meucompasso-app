/** A casca do Mac não deve somar outra margem à tela de Notas. */

import { expect, test } from "@playwright/test";
import { abrirDestino } from "../../web/roteiro/abrir-destino.ts";

test("Notas tem a mesma margem no app, larga e estreita", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    const ponte = (
      window as unknown as {
        webkit: {
          messageHandlers: {
            ponte: { postMessage(mensagem: { type: string; name?: string }): Promise<unknown> };
          };
        };
      }
    ).webkit.messageHandlers.ponte;
    const enviar = ponte.postMessage.bind(ponte);
    ponte.postMessage = (mensagem) => {
      if (mensagem.type === "consultar" && mensagem.name === "cadernos")
        return Promise.resolve({
          contract: "ponte-mac/v1",
          ok: true,
          data: { items: [], quick_total: 0, total: 0 },
        });
      if (mensagem.type === "consultar" && mensagem.name === "notas")
        return Promise.resolve({
          contract: "ponte-mac/v1",
          ok: true,
          data: { items: [], mais: false },
        });
      return enviar(mensagem);
    };
  });
  await abrirDestino(page, "/notas");
  const tela = page.locator(".notas");
  await expect(page.getByRole("heading", { name: "Notas", level: 1 })).toBeVisible();
  const distancia = () =>
    tela.evaluate((elemento) => {
      const conteudo = elemento.closest(".conteudo");
      const titulo = elemento.querySelector("h1");
      if (!conteudo || !titulo) throw new Error("Tela de Notas não encontrada.");
      return titulo.getBoundingClientRect().left - conteudo.getBoundingClientRect().left;
    });
  expect(await distancia()).toBeCloseTo(34, 0);
  await page.setViewportSize({ width: 320, height: 800 });
  await expect(tela).toHaveCSS("padding-left", "16px");
  expect(await distancia()).toBeCloseTo(16, 0);
});
