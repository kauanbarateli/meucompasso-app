// capturas: MS-12-V2 --project=memoria
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { abrirDestino } from "./abrir-destino.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { type Casca, expect, test } from "./casca.ts";

const botao = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const tela = (page: Page) => page.locator("section.financas");
const consulta = "**/api/v1/consultas/contasDoMes**";

async function conferirVariantes(page: Page, estado: string) {
  await page.evaluate(() => document.fonts.ready.then(() => window.scrollTo(0, 0)));
  for (const tema of ["claro", "grafite"] as const) {
    await page.emulateMedia({
      colorScheme: tema === "claro" ? "light" : "dark",
      reducedMotion: "reduce",
    });
    await page.evaluate((cor) => document.documentElement.setAttribute("data-mc-theme", cor), tema);
    for (const largura of [1440, 390]) {
      await page.setViewportSize({ width: largura, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        largura,
      );
      const saldo = tela(page).locator(".financas-grande");
      expect(await saldo.count()).toBeLessThanOrEqual(1);
      await capturarParaAprovacao(
        page,
        {
          ticket: "MS-12",
          titulo: "Finanças",
          tela: estado === "orcamento" ? "orcamento" : "financas",
          estado,
          tema,
          largura,
        },
        {
          diretorio: fileURLToPath(new URL("../../../test-results/fidelidade/", import.meta.url)),
          fullPage: true,
        },
      );
    }
  }
}

async function preencher(page: Page, app: Casca) {
  const resposta = await page.request.get("/api/v1/consultas/contasDoMes", {
    headers: app.cabecalhos(),
  });
  expect(resposta.ok()).toBe(true);
  const { hoje } = (await resposta.json()).data as { hoje: string };
  const dia = (n: number) =>
    hoje.slice(0, 8) + String(Math.min(n, Number(hoje.slice(8)))).padStart(2, "0");
  await botao(page, "Adicionar conta bancária").click();
  const banco = page.getByRole("dialog", { name: "Adicionar conta bancária" });
  await banco.getByLabel("Nome da conta bancária").fill("Conta do dia a dia");
  await banco.getByLabel("Saldo inicial em R$").fill("3560,50");
  await banco.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(tela(page).locator(".financas-grande")).toContainText("3.560,50");
  for (const [descricao, valor, data, tipo, categoria] of [
    ["Feira do bairro", "95,00", dia(4), "saida", "alimentacao"],
    ["Aluguel", "900,00", dia(8), "saida", "moradia"],
    ["Pagamento de projeto", "2400,00", dia(14), "entrada", ""],
    ["Mercado municipal", "685,00", hoje, "saida", "alimentacao"],
  ] as const) {
    await botao(page, "Novo lançamento").click();
    const janela = page.getByRole("dialog", { name: "Novo lançamento" });
    await janela.getByLabel("Descrição").fill(descricao);
    await janela.getByLabel("Tipo", { exact: true }).selectOption(tipo);
    await janela.getByLabel("Valor em R$").fill(valor);
    await janela.getByLabel("Dia", { exact: true }).fill(data);
    if (categoria) await janela.getByLabel("Categoria", { exact: true }).selectOption(categoria);
    await janela.getByLabel("Conta bancária").selectOption({ label: "Conta do dia a dia" });
    await janela.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page.getByRole("list", { name: "Lançamentos do mês" })).toContainText(descricao);
  }
  await botao(page, "Nova conta").click();
  const conta = page.getByRole("dialog", { name: "Adicionar conta", exact: true });
  await conta.getByLabel("Nome da conta").fill("Internet de casa");
  await conta.getByLabel("Valor em R$").fill("119,00");
  await conta.getByLabel(/^Vencimento/).fill(hoje);
  await conta.getByRole("button", { name: "Salvar conta" }).click();
  await expect(page.getByRole("button", { name: /Internet de casa/ }).first()).toBeVisible();
  await botao(page, "Definir limites").click();
  const limites = page.getByRole("dialog", { name: /^Limites de / });
  await limites.getByLabel("Limite de Alimentação em R$").fill("1200,00");
  await limites.getByLabel("Limite de Moradia em R$").fill("1600,00");
  await limites.getByRole("button", { name: "Salvar limites" }).click();
  await expect(tela(page).locator(".orcamento")).toContainText("60% usados");
  return hoje;
}

async function conferirCobertura(page: Page) {
  const area = tela(page);
  await expect(botao(page, "Mostrar valores")).toBeVisible();
  await expect(
    area.locator(
      ".financas-historico, .gastos-grafico, .gastos-tabela, .orcamento-barra, .orcamento-linhas",
    ),
  ).toHaveCount(0);
  const indicios = /R\$|\d+%|4\.280,50|1\.680,00|2\.800,00|Mercado municipal|Internet de casa/;
  expect(await area.textContent()).not.toMatch(indicios);
  expect(
    await area.evaluate((no) =>
      [no, ...no.querySelectorAll("*")]
        .flatMap((el) =>
          Array.from(el.attributes)
            .filter(
              (a) => a.name === "title" || a.name.startsWith("aria-") || a.name.startsWith("data-"),
            )
            .map((a) => a.value),
        )
        .join(" "),
    ),
  ).not.toMatch(indicios);
  expect(await area.ariaSnapshot()).not.toMatch(indicios);
}

test("as três seções em memória respeitam o olho mesmo sem um banco cadastrado", async ({
  page,
  casca,
  app,
}, info) => {
  test.skip(
    casca !== "memoria" || info.project.name.startsWith("mac-"),
    "A prévia usa o orçamento sintético do Painel, que o pacote do Mac não tem.",
  );
  await app.abrir();
  await abrirDestino(page, "/financas");
  await expect(botao(page, "Definir limites")).toBeVisible();
  await conferirVariantes(page, "vazio");

  // A mesma conta de prova do Painel tem orçamento, mas não tem extrato nem contas a pagar.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?panorama=completo");
  await abrirDestino(page, "/financas");
  const area = tela(page);
  await expect(area.locator(".orcamento")).toContainText("37% usados");
  await expect(area.locator(".financas-grande")).toHaveText("Sem saldo");
  await conferirVariantes(page, "geral");
  await botao(page, "Contas").click();
  await expect(area.locator(".financas-grande")).toHaveText("R$ 0,00");
  await conferirVariantes(page, "contas");
  await botao(page, "Orçamento").press("Enter");
  await expect(area.locator(".financas-grande")).toHaveText("R$ 370,00");
  await conferirVariantes(page, "orcamento");
  await botao(page, "Ocultar valores").press("Enter");
  await conferirCobertura(page);
  for (const secao of ["Contas", "Visão geral"]) {
    await botao(page, secao).click();
    await conferirCobertura(page);
  }
  await conferirVariantes(page, "valores-ocultos");
});

test.describe("Com dados do serviço", () => {
  test.skip(({ casca }) => casca !== "next", "Usa uma conta de prova e a preferência gravada.");

  test("um saldo, lançamentos, orçamento e contas sem revelar valores pelo gráfico ou pelo leitor", async ({
    page,
    app,
  }) => {
    await app.abrir();
    await page.goto("/financas");
    await expect(page.getByText("Nenhum lançamento neste mês.")).toBeVisible();
    await expect(botao(page, "Definir limites")).toBeVisible();
    await conferirVariantes(page, "vazio");
    const hoje = await preencher(page, app);
    const area = tela(page);
    await expect(area.locator(".financas-grande")).toHaveText("R$ 4.280,50");
    const movimento = area.locator(".financas-movimento");
    await expect(movimento).toContainText("2.400,00");
    await expect(movimento).toContainText("1.680,00");
    await expect(movimento).toContainText("720,00");
    if (!hoje.endsWith("-01"))
      await expect(area.getByRole("img", { name: /Saldo em contas/ })).toBeVisible();
    await conferirVariantes(page, "geral");
    await botao(page, "Contas").click();
    await expect(area.locator(".financas-grande")).toHaveText("R$ 119,00");
    await conferirVariantes(page, "contas");
    const orcamento = botao(page, "Orçamento");
    await orcamento.focus();
    await orcamento.press("Enter");
    await expect(orcamento).toBeFocused();
    await expect(orcamento).toHaveAttribute("aria-pressed", "true");
    await expect(area.locator(".financas-grande")).toHaveText("R$ 1.680,00");
    await expect(area.locator(".orcamento-categorias")).toContainText("65% do limite");
    await conferirVariantes(page, "orcamento");
    await botao(page, "Ocultar valores").press("Enter");
    await conferirCobertura(page);
    await botao(page, "Contas").click();
    await conferirCobertura(page);
    await botao(page, "Visão geral").click();
    await conferirCobertura(page);
    await conferirVariantes(page, "valores-ocultos");
    await botao(page, "Mostrar valores").click();
    await expect(area.locator(".financas-grande")).toHaveText("R$ 4.280,50");
  });

  test("ocultar durante a edição retira os campos e mantém o rascunho para continuar", async ({
    page,
    app,
  }) => {
    await app.abrir();
    await page.goto("/financas");
    await botao(page, "Novo lançamento").click();
    const janela = page.getByRole("dialog", { name: "Novo lançamento" });
    await janela.getByLabel("Descrição").fill("Feira de domingo");
    await janela.getByLabel("Valor em R$").fill("123,45");
    await page
      .locator('button[aria-label="Ocultar valores"]')
      .evaluate((el: HTMLButtonElement) => el.click());
    await expect(janela.getByText("Valores ocultos", { exact: true })).toBeVisible();
    await expect(janela.locator("input,select")).toHaveCount(0);
    await janela.getByRole("button", { name: "Mostrar valores e continuar" }).click();
    await expect(janela.getByLabel("Descrição")).toHaveValue("Feira de domingo");
    await expect(janela.getByLabel("Valor em R$")).toHaveValue("123,45");
    await page.keyboard.press("Escape");
    await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
    await janela.getByRole("button", { name: "Continuar editando", exact: true }).click();
    await expect(janela.getByLabel("Descrição")).toHaveValue("Feira de domingo");
    await expect(janela.getByLabel("Valor em R$")).toHaveValue("123,45");
  });

  test("uma leitura oculta protege o conjunto, mesmo com resposta antiga na retomada", async ({
    page,
    app,
  }) => {
    await app.abrir();
    await page.goto("/financas");
    await expect(botao(page, "Ocultar valores")).toBeVisible();
    await page.route(
      consulta,
      async (rota) => {
        const resposta = await rota.fetch();
        const json = await resposta.json();
        await rota.fulfill({
          response: resposta,
          json: { ...json, data: { ...json.data, oculto: true, versaoDaPreferencia: 2 } },
        });
      },
      { times: 1 },
    );
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await conferirCobertura(page);
    const mes = await tela(page).locator(".financas-cabecalho p").textContent();
    await botao(page, "Mês seguinte").click();
    await expect(tela(page).locator(".financas-cabecalho p")).not.toHaveText(mes ?? "");
    await conferirCobertura(page);
  });

  test("espera o mês e permite tentar de novo após uma falha no primeiro acesso", async ({
    page,
    app,
  }) => {
    await app.abrir();
    let liberar = () => {};
    const espera = new Promise<void>((pronto) => {
      liberar = pronto;
    });
    await page.route(consulta, async (rota) => {
      await espera;
      await rota.fulfill({
        status: 503,
        json: { error: { code: "indisponivel", message: "Falha de prova." } },
      });
    });
    try {
      await page.goto("/financas");
      await expect(
        page.getByRole("status").filter({ hasText: "Carregando as finanças" }),
      ).toBeVisible();
      await conferirVariantes(page, "carregando");
    } finally {
      liberar();
    }
    await expect(page.getByText("Não foi possível carregar as contas a pagar.")).toBeVisible();
    await conferirVariantes(page, "erro");
    await page.unroute(consulta);
    await botao(page, "Tentar de novo").click();
    await expect(page.getByText("Nenhum lançamento neste mês.")).toBeVisible();
  });

  test("uma releitura sem acesso ou sem rede remove os valores até tentar de novo", async ({
    page,
    app,
  }) => {
    await app.abrir();
    await page.goto("/financas");
    await expect(tela(page).locator(".financas-movimento")).toContainText("R$");
    for (const [codigo, mensagem] of [
      ["sem_permissao", "Você não tem permissão para ver as contas a pagar."],
      ["sem_internet", "Finanças precisa de internet."],
      ["sem_resposta", "Finanças precisa de internet."],
    ] as const) {
      await page.route(consulta, (rota) =>
        rota.fulfill({
          status: codigo === "sem_permissao" ? 403 : 503,
          json: { error: { code: codigo, message: "Falha de prova." } },
        }),
      );
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(page.getByText(mensagem, { exact: true })).toBeVisible();
      await expect(tela(page)).not.toContainText("R$");
      if (codigo !== "sem_resposta") await conferirVariantes(page, codigo);
      await page.unroute(consulta);
      await botao(page, "Tentar de novo").click();
      await expect(tela(page).locator(".financas-movimento")).toContainText("R$");
    }
  });

  test("Novo lançamento guarda um único clique antes de carregar o código", async ({
    page,
    app,
  }) => {
    await app.abrir();
    await page.goto("/financas");
    await expect(page.locator("html[data-vigia]")).toBeAttached();
    const abrir = botao(page, "Novo lançamento");
    const janela = page.getByRole("dialog", { name: "Novo lançamento" });
    let liberar = () => {};
    const espera = new Promise<void>((resolver) => {
      liberar = resolver;
    });
    await page.route("**/_next/static/**/*.js", async (rota) => {
      await espera;
      await rota.continue().catch(() => {});
    });
    try {
      await page.reload({ waitUntil: "commit" });
      await expect(abrir).toHaveAttribute("aria-busy", "true");
      await abrir.click();
      await expect(janela).toHaveCount(0);
    } finally {
      liberar();
    }
    await expect(janela).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(janela).toHaveCount(0);
    await expect(abrir).not.toHaveAttribute("aria-busy");
  });
});
