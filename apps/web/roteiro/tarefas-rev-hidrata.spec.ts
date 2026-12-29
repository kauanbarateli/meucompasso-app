/** Revisão: o período escolhido antes de a tela responder, e logo depois de voltar no histórico. */
import type { Page } from "@playwright/test";
import { expect, test } from "./casca.ts";

const lista = (page: Page) => page.locator(".tarefas-lista");
const linha = (page: Page) => lista(page).locator(".tarefas-linha");

async function escolher(page: Page, nome: string, valor: string) {
  const botao = lista(page).getByRole("button", { name: nome, exact: true });
  if (await botao.isVisible()) await botao.click();
  else await lista(page).getByRole("combobox", { name: "Período", exact: true }).selectOption(valor);
}

async function retrato(page: Page, caso: string, width: number, passo: string) {
  const visto = await page.evaluate(() => ({
    campo: document.querySelector<HTMLSelectElement>("#periodo-tarefas")?.value,
    botao: document.querySelector('.tarefas-periodos [aria-pressed="true"]')?.textContent,
    endereco: location.search,
    linhas: document.querySelectorAll(".tarefas-linha").length,
  }));
  console.log(JSON.stringify({ caso, projeto: test.info().project.name, width, passo, ...visto }));
}

async function preparar(page: Page, app: { abrir(): Promise<void>; tarefaDeOntem(t: string): Promise<void> }, width: number) {
  await page.setViewportSize({ width, height: 844 });
  await app.abrir();
  await app.tarefaDeOntem("Tarefa sintética do período");
}

for (const width of [1440, 390]) {
  for (const espera of [0, 3000]) {
    test(`voltar e escolher Todas · ${width} · espera ${espera}`, async ({ page, app, casca }) => {
      test.skip(casca !== "next", "Só a web com servidor.");
      await preparar(page, app, width);
      await page.goto("/tarefas?periodo=proximas");
      await expect(lista(page).locator(".tarefas-barra")).toBeVisible();
      await page.waitForTimeout(2000);
      await expect(linha(page)).toHaveCount(0);
      await page.goto("/projetos");
      await page.goBack();
      await expect(lista(page).locator(".tarefas-barra")).toBeVisible();
      await page.waitForTimeout(espera);
      await retrato(page, `voltar-${espera}`, width, "antes");
      await escolher(page, "Todas", "");
      await page.waitForTimeout(4000);
      await retrato(page, `voltar-${espera}`, width, "depois");
      await expect(linha(page)).toHaveCount(1);
    });
  }

  test(`o período escolhido antes de hidratar é aplicado · ${width}`, async ({ page, app, casca }) => {
    test.skip(casca !== "next", "Só a web com servidor.");
    await preparar(page, app, width);
    let liberar = () => {};
    const segurado = new Promise<void>((resolver) => {
      liberar = resolver;
    });
    await page.route("**/_next/static/chunks/**", async (rota) => {
      await segurado;
      await rota.continue();
    });
    await page.goto("/tarefas", { waitUntil: "commit" });
    await expect(lista(page).locator(".tarefas-barra")).toBeVisible();
    await escolher(page, "Próximas", "proximas");
    await retrato(page, "segurado", width, "antes");
    liberar();
    await page.waitForTimeout(6000);
    await retrato(page, "segurado", width, "depois");
    const visto = await page.evaluate(() => ({
      campo: document.querySelector<HTMLSelectElement>("#periodo-tarefas")?.value,
      endereco: new URLSearchParams(location.search).get("periodo") ?? "",
      linhas: document.querySelectorAll(".tarefas-linha").length,
    }));
    // O que a tela diz e o que ela mostra precisam concordar.
    expect(visto.linhas).toBe(visto.campo === "proximas" ? 0 : 1);
    expect(visto.endereco).toBe(visto.campo);
  });
}
