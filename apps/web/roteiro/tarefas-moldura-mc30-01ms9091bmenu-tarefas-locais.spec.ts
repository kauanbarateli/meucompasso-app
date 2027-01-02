// capturas: mc30-01ms9091bmenu --project=memoria --project=safari --data-de-hoje
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { build } from "vite";
import { assinaturaDoProduto } from "../../mac/vite.assinatura.ts";

// A página de teste é montada à parte, sem mudar o pacote em uso nem ligar outro servidor.
const arquivos = new Map<string, string | Buffer>();
const origem = "https://tarefas.invalid";
const titulo = "Revisar o roteiro da oficina";
const botao = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
const dialogo = (p: Page) => p.getByRole("dialog");
const fora: string[] = [];
test.beforeAll(async () => {
  const resultado = await build({
    configFile: false,
    plugins: [assinaturaDoProduto()],
    envDir: false,
    publicDir: false,
    logLevel: "error",
    // Em modo biblioteca o Vite deixa a escolha de versão do React para quem o usa.
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      write: false,
      lib: {
        entry: fileURLToPath(new URL("../../mac/roteiro/tarefas-locais-cenario.tsx", import.meta.url)),
        formats: ["es"],
        fileName: () => "local.js",
        cssFileName: "local",
      },
    },
  });
  for (const pacote of Array.isArray(resultado) ? resultado : [resultado]) {
    if (!("output" in pacote)) continue;
    for (const parte of pacote.output) {
      arquivos.set(
        `/${parte.fileName}`,
        parte.type === "chunk" ? parte.code : Buffer.from(parte.source),
      );
    }
  }
  expect([...arquivos.keys()]).toEqual(expect.arrayContaining(["/local.css", "/local.js"]));
});

test.beforeEach(async ({ page }) => {
  fora.length = 0;
  page.on("pageerror", (e) => fora.push(e.message));
  await page.clock.setFixedTime(new Date("2027-01-05T14:00:00Z"));
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    const body = arquivos.get(url.pathname);
    if (url.origin === origem && body)
      return route.fulfill({
        body,
        contentType: url.pathname.endsWith(".svg")
          ? "image/svg+xml"
          : url.pathname.endsWith(".css")
            ? "text/css"
            : "application/javascript",
      });
    if (url.origin === origem && route.request().resourceType() === "document") {
      const tema = url.searchParams.get("tema") === "grafite" ? "grafite" : "claro";
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html lang="pt-BR" data-mc-theme="${tema}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/local.css"><body><div id="local"></div><script type="module" src="/local.js"></script></body></html>`,
      });
    }
    fora.push(route.request().resourceType());
    return route.abort();
  });
});
test.afterEach(async ({ page }) => {
  expect(fora).toEqual([]);
  expect(await page.evaluate(() => sessionStorage.getItem("tarefas.envio"))).toBeNull();
});

async function abrir(page: Page, estado = "lista", tema = "claro") {
  await page.emulateMedia({
    colorScheme: tema === "grafite" ? "dark" : "light",
    reducedMotion: "reduce",
  });
  await page.goto(`${origem}/${estado}?tema=${tema}`);
  expect(fora).toEqual([]);
  await expect(page.locator("h1")).toBeVisible();
  await page.context().setOffline(true);
}
async function foto(page: Page, tema: string, nome: string) {
  await expect(page.locator("body")).not.toContainText(
    /ClickUp|delegação|entrar|conta|fila|em conflito|outro aparelho|enviando|envio|conexão|pessoal/i,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (process.env.CAPTURAS)
    await page.screenshot({
      path: `../../test-results/fidelidade/MS82/${test.info().project.name}-${tema}-${nome}.png`,
      animations: "disabled",
    });
}
for (const tema of ["claro", "grafite"]) {
  test(`${tema} · menu, lista, detalhe, quadro e movimento por teclado`, async ({ page }) => {
    await abrir(page, "lista", tema);
    await expect(page.locator("aside a")).toHaveText([
      "Painel",
      "Tarefas",
      "Notas",
      "Projetos",
      "Agenda",
      "Hábitos",
      "Estudos",
      "Ajustes",
    ]);
    await expect(botao(page, titulo)).toBeVisible();
    await foto(page, tema, "lista");
    await page.getByRole("link", { name: "Tarefas" }).click();
    await expect(page.locator("h1")).toBeFocused();
    await botao(page, titulo).click();
    await expect(dialogo(page).getByLabel("Título", { exact: true })).toHaveValue(titulo);
    await foto(page, tema, "detalhe");
    await page.keyboard.press("Escape");
    await expect(dialogo(page)).toBeHidden();
    await botao(page, "Quadro").click();
    const alca = botao(page, `Mover ${titulo}`);
    await expect(alca).toBeVisible();
    await foto(page, tema, "quadro");
    await alca.focus();
    for (const tecla of ["Space", "ArrowRight", "Space"]) await page.keyboard.press(tecla);
    await expect(
      page
        .getByRole("region", { name: "Em andamento", exact: true })
        .getByText(titulo, { exact: true }),
    ).toBeVisible();
    await botao(page, "Lista").click();
    await expect(page.locator(".tarefas-linha").filter({ hasText: titulo })).toHaveAttribute(
      "data-situacao",
      "in_progress",
    );
  });
}

