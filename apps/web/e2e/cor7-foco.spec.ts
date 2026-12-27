import { expect, test } from "@playwright/test";

const enderecoIsolada = (baseURL: string | undefined, projeto: string) =>
  new URL(projeto.includes("vite") ? "/isolada.html" : "/isolada", baseURL ?? "http://localhost")
    .href;

test("COR7 · clique sem foco abre no campo, aceita espaço e devolve foco à origem", async ({
  page,
  baseURL,
}, info) => {
  await page.goto(enderecoIsolada(baseURL, info.project.name));
  const abrir = page.getByRole("button", { name: "Abrir diálogo isolado" });
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const escondido = document.createElement("input");
    escondido.type = "hidden";
    document.querySelector('dialog[aria-label="Diálogo isolado"]')?.prepend(escondido);
  });
  await abrir.evaluate((el) =>
    el.addEventListener("mousedown", (evento) => evento.preventDefault(), { once: true }),
  );
  await abrir.click();
  const campo = page.getByRole("textbox", { name: "Primeiro campo" });
  await expect(campo).toBeFocused();
  await page.keyboard.type("Comprar pão");
  await expect(campo).toHaveValue("Comprar pão");
  await expect(page.getByRole("dialog", { name: "Diálogo isolado" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(abrir).toBeFocused();
});

for (const estado of ["oculta", "desabilitada"] as const) {
  test(`COR7 · origem ${estado} devolve foco ao destino alternativo`, async ({
    page,
    baseURL,
  }, info) => {
    await page.goto(enderecoIsolada(baseURL, info.project.name));
    const abrir = page.getByRole("button", { name: "Abrir diálogo isolado" });
    await abrir.click();
    await expect(page.getByRole("textbox", { name: "Primeiro campo" })).toBeFocused();
    await abrir.evaluate((el, situacao) => {
      if (situacao === "oculta") (el as HTMLButtonElement).hidden = true;
      else (el as HTMLButtonElement).disabled = true;
    }, estado);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Retorno alternativo" })).toBeFocused();
  });
}

test("COR7 · foco indicado e origem removida continuam funcionando por teclado", async ({
  page,
  baseURL,
}, info) => {
  await page.goto(enderecoIsolada(baseURL, info.project.name));
  const indicado = page.getByRole("button", { name: "Abrir diálogo com foco indicado" });
  await indicado.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Campo indicado" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(indicado).toBeFocused();
  await page.getByRole("button", { name: "Abrir diálogo sem origem" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Retorno alternativo" })).toBeFocused();
});
