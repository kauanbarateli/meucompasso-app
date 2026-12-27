import { expect, test } from "@playwright/test";
import { auditarPagina } from "./auditoria.ts";

test("auditor distingue títulos de destino de controles fora do Tab", async ({ page }) => {
  await page.setContent(`<main id="provas">
    <h1 id="destino" tabindex="-1">Título de destino</h1>
    <button id="botao" tabindex="-1">Botão</button>
    <a id="link" href="#" tabindex="-1">Link</a>
    <div id="div" tabindex="-1">Div</div>
    <h1 id="papel" role="button" tabindex="-1">Botão em título</h1>
    <h1 id="tab" tabindex="0">Título na ordem de Tab</h1>
  </main>`);
  const focos = (await auditarPagina(page, "#provas"))
    .filter((achado) => achado.tipo === "foco")
    .map((achado) => achado.elemento)
    .sort();
  expect(focos).toEqual(["a#link", "button#botao", "div#div", "h1#papel", "h1#tab"]);
});

test("auditor acusa título de destino quando ele não consegue receber foco", async ({ page }) => {
  await page.setContent('<main id="provas"><h1 id="destino" tabindex="-1">Título</h1></main>');
  await page.evaluate(() => {
    const titulo = document.querySelector<HTMLElement>("#destino");
    if (!titulo) throw new Error("Título de prova ausente.");
    titulo.focus = () => {};
  });
  expect(await auditarPagina(page, "#provas")).toEqual(
    expect.arrayContaining([expect.objectContaining({ tipo: "foco", elemento: "h1#destino" })]),
  );
});
