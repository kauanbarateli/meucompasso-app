import { expect, test } from "./casca.ts";

test("compara a abertura do menu antes e depois da ativação da página", async ({ app, page }) => {
  await app.abrir();
  const ready = page.locator("html[data-vigia]");
  await expect(ready).toBeAttached();
  const gate = Promise.withResolvers<void>();
  let held = 0;
  await page.route("**/_next/static/chunks/**", async (route) => {
    if (route.request().resourceType() === "script") {
      held++;
      await gate.promise;
    }
    await route.continue();
  });
  const toggle = page.getByRole("button", { name: "Abrir menu", exact: true });
  const drive = page.locator("#menu-destinos").getByRole("link", { name: "Drive", exact: true });
  try {
    await page.reload({ waitUntil: "commit" });
    await expect.poll(() => held).toBeGreaterThan(0);
    await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
    await expect(ready).toHaveCount(0);
    await toggle.click();
  } finally {
    gate.resolve();
  }
  await expect(ready).toBeAttached();
  await page.waitForLoadState("load");
  const openedEarly = await drive.isVisible();
  if (openedEarly) {
    await page.getByRole("button", { name: "Fechar menu", exact: true }).click();
  }
  await toggle.click();
  await expect(drive).toBeVisible();
  console.log(JSON.stringify({ cliqueAnteriorAbriu: openedEarly, cliqueAposAtivacaoAbriu: true }));
});
