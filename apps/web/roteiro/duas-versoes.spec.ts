/** A mesma nota mudada em duas abas: comparar, escolher pelo teclado e ficar com as duas. */

import type { Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { abrirDestino } from "./abrir-destino.ts";
import { esperarBotoesLivres } from "./botoes-livres.ts";
import { capturarVariantes } from "./capturas.ts";
import { cartaoDaNota, expect, notaSalva, test } from "./casca.ts";

test.beforeEach(async ({ page }) => {
  if (process.env.CAPTURAS === "1") await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
});

test.beforeEach(({ casca }) => {
  test.skip(casca !== "next", "As notas gravam no serviço.");
});

const texto = (page: Page) => page.getByRole("textbox", { name: "Texto da nota" });
const cartoes = (page: Page) => page.getByRole("list", { name: "Notas", exact: true });

test("a edição recusada aparece ao lado da que ficou, e as duas viram notas", async ({
  page,
  app,
}) => {
  // Três gravações esperam a pausa de 5 s de quem escreve, em duas abas: não cabe em 30 s.
  test.slow();
  // Um passo que travar diz o nome, em vez de só esgotar o caso.
  page.setDefaultTimeout(15_000);
  await app.abrir();
  await expect(page.locator("html[data-vigia]")).toBeAttached();
  await abrirDestino(page, ENDERECOS.notas);
  await page.getByRole("button", { name: "Nova nota", exact: true }).click();
  // Digitado antes de o título ter o foco, o começo se perde.
  await expect(page.getByRole("textbox", { name: "Título" })).toBeFocused();
  await page.keyboard.type("Reunião sintética");
  await texto(page).click();
  await page.keyboard.type("Fica marcada na terça");
  await expect(notaSalva(page)).toBeVisible({ timeout: 15_000 });

  // A outra aba salva primeiro; esta segue com a versão antiga.
  const outra = await page.context().newPage();
  outra.setDefaultTimeout(15_000);
  await outra.goto(ENDERECOS.notas);
  await cartaoDaNota(outra, "Reunião sintética").click();
  await texto(outra).click();
  await outra.keyboard.press("ControlOrMeta+a");
  await outra.keyboard.type("Fica marcada na quinta");
  await expect(notaSalva(outra)).toBeVisible({ timeout: 15_000 });
  await outra.close();

  await texto(page).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Fica marcada na sexta");

  await expect(page.getByRole("heading", { name: "Duas versões" })).toBeFocused({
    timeout: 15_000,
  });
  const daNota = page.getByRole("region", { name: "Na nota" });
  const aOutra = page.getByRole("region", { name: "A outra versão" });
  await expect(daNota).toContainText("Fica marcada na quinta");
  await expect(aOutra).toContainText("Fica marcada na sexta");
  // A diferença é dita por texto e por sinal, e a palavra é marcada dos dois lados.
  await expect(daNota).toContainText("≠ Diferente");
  await expect(daNota.locator("mark")).toHaveText("quinta");
  await expect(aOutra.locator("mark")).toHaveText("sexta");
  await expect(cartoes(page)).toContainText("≠ Duas versões");
  await esperarBotoesLivres(page.locator(".nota-versoes"));
  await capturarVariantes(
    page,
    { ticket: "MC07-03", titulo: "Duas versões da nota", tela: "nota", estado: "comparacao" },
    [1440, 768, 320],
  );

  await page.getByRole("button", { name: "Salvar como duas notas" }).focus();
  await page.keyboard.press("Enter");

  await expect(page.locator(".notas-aviso")).toContainText("Agora são duas notas.");
  await expect(cartaoDaNota(cartoes(page), "Reunião sintética")).toHaveCount(2);
  await expect(cartoes(page)).not.toContainText("Duas versões");
  await expect(texto(page)).toContainText("Fica marcada na quinta");
});
