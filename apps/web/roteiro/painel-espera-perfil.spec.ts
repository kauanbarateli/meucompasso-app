import type { Page } from "@playwright/test";
import { expect, test } from "./casca.ts";

const PERFIL = /\/consultas\/perfisDoPainel/;

/** Uma página nova em Tarefas não tem o perfil no HTML nem na memória da sessão. */
async function abrirTarefas(page: Page) {
  await page.goto("/tarefas");
  await expect(page.getByText("Nenhuma tarefa nesta lista.")).toBeVisible();
}

async function irAoPainel(page: Page) {
  await page.locator("nav").getByRole("link", { name: "Painel", exact: true }).first().click();
}

test("a troca de tela lê cada bloco uma vez", async ({ page, app, casca }) => {
  await app.abrir();
  await abrirTarefas(page);
  const pedidos: Record<string, number> = {};
  page.on("request", (p) => {
    const nome = /\/consultas\/([A-Za-z]+)/.exec(p.url())?.[1];
    if (nome) pedidos[nome] = (pedidos[nome] ?? 0) + 1;
  });
  const ler = () => page.evaluate(() => ({ ...window.memoria.consultasPorNome }));
  const antes: Record<string, number> = casca === "memoria" ? await ler() : {};
  if (casca === "next")
    await page.route(PERFIL, async (r) => {
      await new Promise((ok) => setTimeout(ok, 1500));
      await r.continue();
    });
  await irAoPainel(page);
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Dias da semana" })).toBeVisible();
  await expect(page.getByText("Qual é a próxima conta?")).toBeVisible();
  await expect(page.getByText("Carregando o orçamento…")).toHaveCount(0);
  const depois: Record<string, number> = casca === "memoria" ? await ler() : pedidos;
  const lidas = Object.fromEntries(
    Object.entries(depois).map(([n, v]) => [n, v - (antes[n] ?? 0)]),
  );
  expect(lidas).toMatchObject({
    perfisDoPainel: 1,
    escolhasDeModulos: 1,
    contasDoPainel: 1,
    projetos: 1,
    agendaDoSeuDia: 1,
    agendaDoPainel: 1,
    leituraAtual: 1,
    rotinaDeHabitos: 1,
    drive: 1,
    orcamentoDoMes: 1,
  });
  expect(Object.entries(lidas).filter(([, v]) => v > 1)).toEqual([]);
});

test("a espera fica visível até chegar a ordem salva, sem mostrar a padrão", async ({
  page,
  app,
  casca,
}) => {
  await app.abrir();
  await page.getByRole("button", { name: "Personalizar painel" }).click();
  const janela = page.getByRole("dialog", { name: "Personalizar painel" });
  await janela.getByRole("button", { name: "Descer Tarefas de hoje" }).click();
  await janela.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(janela).toHaveCount(0);
  const blocos = page.locator(".painel [data-bloco]");
  await expect(page.locator(".painel-coluna [data-bloco]").first()).toBeVisible();
  const salva = await blocos.evaluateAll((nos) => nos.map((el) => el.getAttribute("data-bloco")));
  expect(salva).toContain("tarefas");

  const liberar = Promise.withResolvers<void>();
  if (casca === "memoria")
    await page.evaluate(() => sessionStorage.setItem("segurar_perfis", "sim"));
  await abrirTarefas(page);
  // A ordem no fim não basta. Registre também uma grade que apareça só de passagem.
  const ordens = await page.evaluateHandle(() => {
    const vistas = new Set<string>();
    const observar = new MutationObserver(() => {
      const itens = document.querySelectorAll(".painel [data-bloco]");
      if (itens.length) vistas.add([...itens].map((el) => el.getAttribute("data-bloco")).join());
    });
    observar.observe(document, { childList: true, subtree: true });
    return { vistas, observar };
  });
  if (casca === "next")
    await page.route(PERFIL, async (r) => {
      await liberar.promise;
      await r.continue();
    });
  try {
    await irAoPainel(page);
    const painel = page.locator(".painel");
    const aviso = painel.getByRole("status");
    await expect(aviso).toHaveText("Carregando perfis…");
    await expect(aviso).toBeInViewport();
    expect((await painel.boundingBox())?.height ?? 0).toBeGreaterThan(0);
    await expect(blocos).toHaveCount(0);
    await expect(aviso).toHaveText("Os perfis estão demorando para carregar.");
    await expect(aviso).toBeVisible();
    await expect(blocos).toHaveCount(0);
  } finally {
    liberar.resolve();
    if (casca === "memoria") await page.evaluate(() => window.memoria.soltarPerfis());
  }
  await expect(page.locator(".painel-coluna [data-bloco]").first()).toBeVisible();
  const vistas = await ordens.evaluate(({ vistas, observar }) => {
    observar.disconnect();
    return [...vistas];
  });
  expect(vistas).toEqual([salva.join()]);
});

test("a falha do perfil encerra a espera e oferece nova tentativa", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A falha é uma resposta HTTP do serviço.");
  await app.abrir();
  await abrirTarefas(page);
  await page.route(
    PERFIL,
    (rota) =>
      rota.fulfill({
        status: 503,
        json: { error: { code: "indisponivel", message: "Falha de prova." } },
      }),
    { times: 1 },
  );
  await irAoPainel(page);
  const tentar = page.getByRole("button", {
    name: "Não foi possível carregar os perfis. Tentar novamente",
  });
  await expect(tentar).toBeVisible();
  await expect(page.locator(".painel-espera")).toHaveCount(0);
  await tentar.click();
  await expect(page.locator(".painel.panorama")).toBeVisible();
  await expect(tentar).toHaveCount(0);
});
