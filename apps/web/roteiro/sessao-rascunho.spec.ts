/** Sessão recusada na casca do Painel: uma regra só, pausar sem sair e sem perder o texto. */
import type { Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import {
  type Acesso,
  acompanharPedidosDaApi,
  criarConta,
  entrar,
  expect,
  ouvirAvisosDeSaida,
  test,
} from "./casca.ts";

const RASCUNHO = "Rascunho sintético ainda não enviado";

/** O que o navegador faz com uma aba que sai da frente e depois volta. */
const irEVoltar = (page: Page) =>
  page.evaluate(() => {
    for (const estado of ["hidden", "visible"]) {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => estado });
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    }
  });

const aviso = (page: Page) =>
  page.getByRole("dialog").filter({ hasText: "A sessão acabou. Entre de novo para continuar." });

const sairPorFora = (page: Page, { titular }: Acesso, origem: string) =>
  page.request.post("/api/sair", { headers: { origin: origem }, form: { conta: titular } });

async function noPainel(page: Page) {
  const pessoa = await criarConta();
  await entrar(page, pessoa);
  await expect(page.locator("html[data-vigia]")).toBeAttached();
  return pessoa;
}

/** Janela de tarefa nova aberta na tela de Tarefas, aonde se chega sem recarregar. */
async function comRascunhoDeTarefa(page: Page) {
  const pedidos = acompanharPedidosDaApi(page);
  const pessoa = await noPainel(page);
  await page.getByRole("link", { name: "Tarefas" }).first().click();
  await expect(page).toHaveURL(ENDERECOS.tarefas);
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  await page.getByLabel("O que você precisa fazer?").fill(RASCUNHO);
  await page.getByLabel("Prazo").selectOption("sem_data");
  await pedidos.aguardar();
  pedidos.encerrar();
  return pessoa;
}

/** Ajustes não tem campo para escrever: o que há da conta ali é o perfil. */
async function nosAjustes(page: Page) {
  const pedidos = acompanharPedidosDaApi(page);
  const pessoa = await noPainel(page);
  await page.goto(ENDERECOS.ajustes);
  await expect(page.locator("html[data-vigia]")).toBeAttached();
  await expect(page.getByText(pessoa.email)).toBeVisible();
  await pedidos.aguardar();
  pedidos.encerrar();
  return pessoa;
}

const TELAS = [
  {
    tela: "Nova tarefa",
    abrir: comRascunhoDeTarefa,
    oQueE: (page: Page) => page.getByLabel("O que você precisa fazer?"),
    deVolta: async (page: Page) => {
      await expect(page).toHaveURL(/\/tarefas$/);
      await expect(page.getByLabel("O que você precisa fazer?")).toHaveValue(RASCUNHO);
      await expect(page.getByLabel("Prazo")).toHaveValue("sem_data");
    },
  },
  {
    tela: "Ajustes",
    abrir: nosAjustes,
    oQueE: (page: Page) => page.locator(".conta-perfil"),
    deVolta: (page: Page) => expect(page.locator(".conta-perfil")).toBeVisible(),
  },
];

for (const { tela, abrir, oQueE, deVolta } of TELAS) {
  test.describe(`${tela} com a sessão vencida`, () => {
    test.skip(({ casca }) => casca !== "next", "A sessão é da casca web.");

    test("a mesma conta reabre com o que estava lá", async ({ page, context, baseURL }) => {
      const pessoa = await abrir(page);
      await sairPorFora(page, pessoa, baseURL as string);
      await irEVoltar(page);
      await expect(aviso(page)).toBeVisible();
      await expect(oQueE(page)).toBeHidden();

      await entrar(await context.newPage(), pessoa);
      await irEVoltar(page);

      await deVolta(page);
      await expect(aviso(page)).toHaveCount(0);
    });

    test("outra conta não vê nada", async ({ page, context, baseURL }) => {
      const pessoa = await abrir(page);
      await sairPorFora(page, pessoa, baseURL as string);
      await entrar(await context.newPage(), await criarConta());

      const recusa = page.waitForResponse("**/api/v1/consultas/minhaConta");
      await irEVoltar(page);
      expect((await recusa).status()).toBe(401);

      await expect(aviso(page)).toBeVisible();
      await expect(oQueE(page)).toBeHidden();
      const arvore = await page.locator("body").ariaSnapshot();
      expect(arvore).not.toContain(pessoa.email);
      expect(arvore).not.toContain(RASCUNHO);
    });
  });
}

test("Ajustes antes de o vigia ligar: esconder, trocar de conta e voltar não mostra nada", async ({
  page,
  context,
  baseURL,
  casca,
}) => {
  test.skip(casca !== "next", "A sessão é da casca web.");
  const pessoa = await nosAjustes(page);
  await page.route("**/_next/static/**/*.js", () => new Promise(() => {}));
  await page.reload({ waitUntil: "commit" });
  await expect(page.getByText(pessoa.email)).toBeVisible();

  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
  });
  await sairPorFora(page, pessoa, baseURL as string);
  await entrar(await context.newPage(), await criarConta());
  await irEVoltar(page);

  await expect(page.getByText(pessoa.email)).toBeHidden();
  // Nem na árvore que o leitor de tela lê sobra algo da primeira conta.
  expect(await page.locator("body").ariaSnapshot()).not.toContain(pessoa.email);
});

test("consulta sem sessão não tira ninguém da tela, com ou sem texto", async ({ page, casca }) => {
  test.skip(casca !== "memoria", "A consulta de prova está na casca sintética.");
  await page.goto("/rascunho?blocosDeProva=1");
  await page.evaluate(() => {
    window.memoria.semSessaoDeProva = true;
  });
  await page.getByRole("button", { name: "Reler consulta" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Sessão de prova vencida" }),
  ).toBeVisible();
  await page.evaluate(
    () =>
      new Promise<void>((resolver) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolver())),
      ),
  );
  await expect(page).not.toHaveURL(/#entrada$/);
});

for (const gatilho of ["outra aba", "Sair desta página"]) {
  test(`${gatilho} sai com rascunho sem aviso do navegador`, async ({
    page,
    context,
    baseURL,
    casca,
  }) => {
    test.skip(casca !== "next", "A sessão é da casca web.");
    const pessoa = await comRascunhoDeTarefa(page);
    const avisos = ouvirAvisosDeSaida(page);
    if (gatilho === "outra aba") {
      const outra = await context.newPage();
      await outra.goto("/privacidade");
      await sairPorFora(outra, pessoa, baseURL as string);
      await outra.evaluate(
        (titular) => new BroadcastChannel("saida").postMessage(titular),
        pessoa.titular,
      );
    } else {
      await sairPorFora(page, pessoa, baseURL as string);
      await irEVoltar(page);
      await expect(aviso(page)).toBeVisible();
      await page.getByRole("button", { name: gatilho }).click();
    }

    await expect(page).toHaveURL("/entrar");
    expect(avisos).toEqual([]);
    await expect(page.getByLabel("O que você precisa fazer?")).toHaveCount(0);
  });
}

test("uma saída pelo navegador ainda avisa quando há rascunho", async ({ page, casca }) => {
  test.skip(casca !== "next", "A sessão é da casca web.");
  await comRascunhoDeTarefa(page);
  const avisos = ouvirAvisosDeSaida(page);
  await page.evaluate(() => window.location.assign("/privacidade"));
  await expect.poll(() => avisos).toEqual(["beforeunload"]);
  await expect(page.getByLabel("O que você precisa fazer?")).toHaveValue(RASCUNHO);
});
