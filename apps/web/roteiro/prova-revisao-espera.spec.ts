import type { Page } from "@playwright/test";
import { expect, test } from "./casca.ts";

/** Chegar ao Painel por dentro do aplicativo, sem o perfil na primeira resposta. */
async function irAoPainel(page: Page) {
  await page.locator("nav").getByRole("link", { name: "Painel", exact: true }).first().click();
}
const PERFIL = /\/consultas\/perfisDoPainel/;

test("a troca de tela lê cada bloco uma vez", async ({ page, app, casca }) => {
  await app.abrir();
  await page.goto("/tarefas");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await page.waitForTimeout(1500);
  const pedidos: Record<string, number> = {};
  page.on("request", (p) => {
    const nome = /\/consultas\/([A-Za-z]+)/.exec(p.url())?.[1];
    if (nome) pedidos[nome] = (pedidos[nome] ?? 0) + 1;
  });
  const ler = () => page.evaluate(() => ({ ...window.memoria.consultasPorNome }));
  const antes = casca === "memoria" ? await ler() : {};
  if (casca === "next")
    await page.route(PERFIL, async (r) => {
      await new Promise((ok) => setTimeout(ok, 1500));
      await r.continue();
    });
  await irAoPainel(page);
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
  await page.waitForTimeout(1500);
  const depois: Record<string, number> = casca === "memoria" ? await ler() : pedidos;
  const lidas = Object.fromEntries(
    Object.entries(depois).map(([n, v]) => [n, v - ((antes as Record<string, number>)[n] ?? 0)]),
  );
  console.log(`LEITURAS ${test.info().project.name} ${JSON.stringify(lidas)}`);
  expect(Object.entries(lidas).filter(([, v]) => v > 1)).toEqual([]);
});

test("enquanto espera, a tela diz que está carregando", async ({ page, app, casca }) => {
  await app.abrir();
  await page.goto("/tarefas");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await page.waitForTimeout(1500);
  if (casca === "next")
    await page.route(PERFIL, async (r) => {
      await new Promise((ok) => setTimeout(ok, 4000));
      await r.continue();
    });
  else
    await page.evaluate(() => {
      window.memoria.atrasoDasConsultas = 4000;
    });
  await irAoPainel(page);
  await page.waitForTimeout(1500);
  const visto = await page.evaluate(() => {
    const painel = document.querySelector<HTMLElement>(".painel");
    return {
      endereco: location.pathname,
      escondido: painel?.hidden ?? null,
      altura: painel?.getBoundingClientRect().height ?? null,
      principal: document.querySelector("main")?.innerText.slice(0, 400) ?? null,
    };
  });
  console.log(`ESPERA ${test.info().project.name} ${JSON.stringify(visto)}`);
  expect(visto.altura ?? 0, JSON.stringify(visto)).toBeGreaterThan(0);
});
