// capturas: LG-01
import type { Locator, Page } from "@playwright/test";
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";

test.beforeEach(async ({ page }) => {
  if (process.env.CAPTURAS === "1") await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
});

async function abrirAjustesDaCopia(page: Page, casca: "next" | "memoria") {
  if (casca === "next") await page.goto("/ajustes/baixar-dados");
  else {
    await page.getByRole("link", { name: /minha conta/i }).click();
    await page.locator('a[href="/ajustes/baixar-dados"]').click();
  }
}

function secaoDaCopia(page: Page) {
  return page
    .locator("section")
    .filter({
      has: page.getByRole("heading", { name: "Baixar meus dados", exact: true }),
    })
    .last();
}

async function capturar(page: Page, elemento: Locator, estado: string) {
  if (process.env.CAPTURAS !== "1" || test.info().project.name !== "memoria") return;
  const viewport = page.viewportSize();
  for (const largura of [1440, 320]) {
    await page.setViewportSize({ width: largura, height: 900 });
    for (const tema of ["claro", "grafite"] as const) {
      await page.evaluate(
        (valor) => document.documentElement.setAttribute("data-mc-theme", valor),
        tema,
      );
      await capturarParaAprovacao(elemento, {
        ticket: "LG-01",
        titulo: "Baixar meus dados",
        tela: "baixar-dados",
        estado,
        tema,
        largura,
      });
    }
  }
  if (viewport) await page.setViewportSize(viewport);
  await page.evaluate(() => document.documentElement.removeAttribute("data-mc-theme"));
}

test("pede a cópia com teclado e mostra o prazo e as partes numeradas", async ({
  page,
  app,
  casca,
}) => {
  let estado = "empty";
  let liberar = () => {};
  const primeiraLeitura = new Promise<void>((resolver) => {
    liberar = resolver;
  });
  await page.route("**/api/v1/exportacao", async (rota) => {
    if (rota.request().method() === "POST") estado = "preparing";
    if (estado === "empty") await primeiraLeitura;
    await rota.fulfill({
      json: {
        data: {
          status: estado,
          requested_at: estado === "empty" ? null : "2026-03-18T14:00:00Z",
          expires_at: estado === "ready" ? "2027-03-23T14:00:00Z" : null,
          parts:
            estado === "ready"
              ? [1, 2].map((numero) => ({
                  number: numero,
                  url: `/api/v1/exportacao/01a5f3c0-0000-7000-8000-000000000000/${numero}`,
                }))
              : [],
        },
      },
    });
  });
  await app.abrir();
  await abrirAjustesDaCopia(page, casca);
  const secao = secaoDaCopia(page);
  try {
    await expect(secao.getByRole("status")).toContainText("Carregando");
    await capturar(page, secao, "01-carregando");
  } finally {
    liberar();
  }
  const pedir = secao.getByRole("button", { name: "Pedir uma cópia" });
  await expect(pedir).toBeVisible();
  await capturar(page, secao, "02-sem-pedido");
  await pedir.focus();
  await page.keyboard.press("Enter");
  // A exclusão da conta pede a senha na mesma página: aqui é o campo da janela da cópia.
  const senha = page
    .getByRole("dialog", { name: "Confirme sua senha" })
    .getByLabel("Senha da conta");
  await expect(senha).toBeFocused();
  await capturar(page, page.getByRole("dialog"), "03-confirmacao");
  await senha.fill("Frase sintética do roteiro");
  await senha.press("Enter");
  await expect(secao.getByRole("status")).toContainText("Preparando");
  await expect(secao.getByRole("status")).toContainText("Você pode fechar esta página");
  await expect(secao.getByRole("status").locator("time")).toHaveAttribute(
    "datetime",
    "2026-03-18T14:00:00Z",
  );
  await expect(page.getByRole("dialog")).not.toBeVisible();
  const retorno = secao.getByRole("status").locator("..");
  await expect(retorno).toBeFocused();
  await expect(retorno).toHaveCSS("outline-width", "3px");
  await expect(retorno).toHaveCSS("outline-offset", "1px");
  await capturar(page, secao, "04-preparando");

  estado = "ready";
  await secao.getByRole("button", { name: "Atualizar situação" }).click();
  await expect(secao.getByRole("status")).toContainText("23 de março de 2027");
  await expect(secao.getByRole("link", { name: "Baixar parte 1" })).toBeVisible();
  await expect(secao.getByRole("link", { name: "Baixar parte 2" })).toBeVisible();
  await expect(
    secao.getByText("Extraia todas as partes na mesma pasta antes de abrir inicio.html."),
  ).toBeVisible();
  await secao.getByText("O que fica de fora").click();
  await expect(secao.getByText(/Senhas, códigos, tokens de sessão/)).toBeVisible();
  await expect(secao.getByText(/Cofre/)).toHaveCount(0);

  await capturar(page, secao, "05-pronto");

  estado = "expired";
  await page.reload();
  await expect(secao.getByRole("status")).toContainText("O prazo para baixar a cópia venceu");
  await expect(pedir).toBeVisible();
  await capturar(page, secao, "06-vencido");
});

test("explica quando o armazenamento da exportação está indisponível", async ({
  page,
  app,
  casca,
}) => {
  await page.route("**/api/v1/exportacao", (rota) =>
    rota.fulfill({
      status: 503,
      json: {
        error: {
          code: "armazenamento_indisponivel",
          message: "Baixar seus dados está indisponível neste momento. Tente novamente mais tarde.",
        },
      },
    }),
  );
  await app.abrir();
  await abrirAjustesDaCopia(page, casca);
  await expect(
    page.getByRole("alert").filter({ hasText: "Baixar seus dados está indisponível" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Tentar novamente" })).toBeVisible();
  await capturar(page, secaoDaCopia(page), "09-armazenamento-indisponivel");
});

test("mostra falha da preparação e permite pedir outra cópia", async ({ page, app, casca }) => {
  await page.route("**/api/v1/exportacao", (rota) =>
    rota.fulfill({
      json: { data: { status: "failed", expires_at: null, parts: [] } },
    }),
  );
  await app.abrir();
  await abrirAjustesDaCopia(page, casca);
  const secao = secaoDaCopia(page);
  await expect(secao.getByRole("status")).toContainText("Não foi possível preparar a sua cópia");
  await expect(secao.getByRole("status")).toContainText("Seus dados não foram perdidos");
  await expect(secao.getByRole("button", { name: "Pedir uma cópia" })).toBeVisible();
  await capturar(page, secao, "07-falha-na-preparacao");
});

test("explica que a sessão atual não permite abrir a cópia", async ({ page, app, casca }) => {
  await page.route("**/api/v1/exportacao", (rota) =>
    rota.fulfill({
      status: 403,
      json: { error: { code: "sem_permissao", message: "Este acesso não permite essa ação." } },
    }),
  );
  await app.abrir();
  await abrirAjustesDaCopia(page, casca);
  const secao = secaoDaCopia(page);
  await expect(secao.getByRole("alert")).toContainText("Este acesso não permite essa ação.");
  await capturar(page, secao, "08-sem-permissao");
});

test("explica a falta de conexão e oferece nova tentativa", async ({ page, app, casca }) => {
  await page.route("**/api/v1/exportacao", (rota) => rota.abort("internetdisconnected"));
  await app.abrir();
  await abrirAjustesDaCopia(page, casca);
  const secao = secaoDaCopia(page);
  await expect(secao.getByRole("alert")).toContainText("Confira a internet");
  await expect(secao.getByRole("button", { name: "Tentar novamente" })).toBeVisible();
  await capturar(page, secao, "10-sem-internet");
});

test("aguarda o fuso da conta para mostrar o prazo", async ({ page, casca }) => {
  test.skip(casca !== "memoria", "A casca em memória permite segurar a consulta de conta.");
  await page.route("**/api/v1/exportacao", (rota) =>
    rota.fulfill({
      json: {
        data: {
          status: "ready",
          expires_at: "2027-03-23T14:00:00Z",
          parts: [{ number: 1, url: "/api/v1/exportacao/01a5f3c0-0000-7000-8000-000000000000/1" }],
        },
      },
    }),
  );
  await page.goto("/ajustes/baixar-dados?contaLenta");
  const secao = secaoDaCopia(page);
  await expect(secao.getByRole("link", { name: "Baixar cópia" })).toBeVisible();
  await expect(secao.getByRole("status")).toContainText("Sua cópia está pronta.");
  await expect(secao.locator("time")).toHaveCount(0);
});

test("a cópia fica pronta mesmo depois de mais de um minuto", async ({ page, app, casca }) => {
  let leituras = 0;
  let pronta = false;
  await page.route("**/api/v1/exportacao", async (rota) => {
    leituras++;
    await rota.fulfill({
      json: {
        data: {
          status: pronta ? "ready" : "preparing",
          requested_at: "2026-03-18T14:00:00Z",
          expires_at: pronta ? "2027-03-23T14:00:00Z" : null,
          parts: pronta
            ? [{ number: 1, url: "/api/v1/exportacao/01a5f3c0-0000-7000-8000-000000000000/1" }]
            : [],
        },
      },
    });
  });
  await app.abrir();
  await page.clock.install();
  await abrirAjustesDaCopia(page, casca);
  const secao = secaoDaCopia(page);
  await expect(secao.getByRole("status")).toContainText("Preparando");
  for (const espera of [5_000, 10_000, 20_000, 30_000]) {
    const antes = leituras;
    await page.clock.runFor(espera);
    await expect.poll(() => leituras).toBeGreaterThan(antes);
    await expect(secao.getByRole("button", { name: "Atualizar situação" })).toBeEnabled();
  }
  pronta = true;
  await page.clock.runFor(30_000);
  await expect(secao.getByRole("status")).toContainText("Sua cópia está pronta.");
  await expect(secao.getByRole("link", { name: "Baixar cópia" })).toBeVisible();
  const concluidas = leituras;
  await page.clock.runFor(90_000);
  expect(leituras).toBe(concluidas);
});

test("pausa as consultas com a aba escondida e relê quando ela volta", async ({
  page,
  app,
  casca,
}) => {
  let leituras = 0;
  let pronta = false;
  await page.route("**/api/v1/exportacao", async (rota) => {
    leituras++;
    await rota.fulfill({
      json: {
        data: {
          status: pronta ? "ready" : "preparing",
          requested_at: "2026-03-18T14:00:00Z",
          expires_at: null,
          parts: [],
        },
      },
    });
  });
  await app.abrir();
  await page.clock.install();
  await abrirAjustesDaCopia(page, casca);
  const secao = secaoDaCopia(page);
  await expect(secao.getByRole("status")).toContainText("Preparando");
  await expect(secao.getByRole("button", { name: "Atualizar situação" })).toBeEnabled();
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("online"));
  });
  const escondida = leituras;
  await page.clock.runFor(90_000);
  expect(leituras).toBe(escondida);
  pronta = true;
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(secao.getByRole("status")).toContainText("Sua cópia está pronta.");
  await expect.poll(() => leituras).toBe(escondida + 1);
});
