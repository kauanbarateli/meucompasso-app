import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { expect, test } from "./casca.ts";
import { ajustesDeIaDeProva, comandoDaIaDeProva } from "./memoria/dados-ia.ts";

const destino = new URL("../../../test-results/fidelidade/MC24-01/", import.meta.url);

async function prepararIa(
  page: Page,
  casca: "next" | "memoria",
  cenario: "disponivel" | "teto_atingido" | "sem_permissao" = "disponivel",
) {
  const dados = ajustesDeIaDeProva(true);
  if (cenario === "teto_atingido") dados.status = cenario;
  if (casca === "memoria") {
    await page.addInitScript(
      (valor) => sessionStorage.setItem("ajustes_ia_de_prova", valor),
      cenario,
    );
    return;
  }
  await page.route("**/api/v1/consultas/ajustesDeIa", (rota) =>
    cenario === "sem_permissao"
      ? rota.fulfill({
          status: 403,
          json: { error: { code: "sem_permissao", message: "Sem permissão." } },
        })
      : rota.fulfill({ json: { data: dados } }),
  );
  await page.route("**/api/v1/comandos", (rota) => {
    const operacao = rota.request().postDataJSON();
    const versao = comandoDaIaDeProva(dados, operacao);
    return rota.fulfill({
      json: {
        receipt: {
          result: versao ? "applied" : "rejected",
          operation_id: operacao.operation_id,
          entity_id: operacao.entity_id,
          code: versao ? null : "invalido",
          message: null,
          version: versao,
        },
      },
    });
  });
}

test("Ajustes de IA muda somente a fonte acionada e funciona por teclado", async ({
  app,
  casca,
  page,
}) => {
  await prepararIa(page, casca);
  await app.abrir();
  await page.getByRole("link", { name: /minha conta/i }).click();
  await expect(page.getByRole("heading", { name: "Inteligência artificial" })).toBeVisible();
  await expect(page.getByText("Fornecedor de teste", { exact: true })).toBeVisible();
  const fonte = page.getByRole("switch", { name: "Agenda de estudo" });
  const outra = page.getByRole("switch", { name: "Agenda pessoal" });
  await expect(fonte).not.toBeChecked();
  await expect(outra).not.toBeChecked();
  await fonte.focus();
  await page.keyboard.press("Space");
  await expect(fonte).toBeChecked();
  await expect(fonte).toBeFocused();
  await expect(outra).not.toBeChecked();
  await page.keyboard.press("Space");
  await expect(fonte).not.toBeChecked();
});

test("Ajustes de IA fica indisponível na configuração de partida", async ({ app, page }) => {
  await app.abrir();
  await page.getByRole("link", { name: /minha conta/i }).click();
  await expect(page.getByText("A inteligência artificial está indisponível.")).toBeVisible();
  await expect(page.getByText("Fornecedor de teste", { exact: true })).toHaveCount(0);
});

test("Ajustes avisa quando a IA atinge o teto e a lista de tarefas continua acessível", async ({
  app,
  casca,
  page,
}) => {
  await prepararIa(page, casca, "teto_atingido");
  await app.abrir();
  await page.getByRole("link", { name: /minha conta/i }).click();
  await expect(page.getByText(/O limite mensal foi atingido/)).toBeVisible();
  await expect(page.getByText("Renova em 31/12 às 21:00.")).toBeVisible();
  await expect(page.getByText("Pedidos sem confirmação contam até a renovação.")).toBeVisible();
  await page.getByRole("link", { name: "Tarefas", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Tarefas", exact: true })).toBeVisible();
});

test("Ajustes avisa quando a sessão não pode ler as permissões de IA", async ({
  app,
  casca,
  page,
}) => {
  await prepararIa(page, casca, "sem_permissao");
  await app.abrir();
  await page.getByRole("link", { name: /minha conta/i }).click();
  await expect(
    page.getByText("Você não pode alterar estas permissões nesta sessão."),
  ).toBeVisible();
  await expect(page.locator("#ajustes-inteligencia-artificial").getByRole("switch")).toHaveCount(0);
});

test("fotografa as permissões de IA em três larguras e dois temas", async ({
  app,
  casca,
  page,
}, info) => {
  test.skip(process.env.MC24_CAPTURAS !== "1" || info.project.name !== "memoria");
  await prepararIa(page, casca);
  await app.abrir();
  await page.getByRole("link", { name: /minha conta/i }).click();
  await expect(page.getByRole("switch", { name: "Tarefas" })).toBeVisible();
  const secao = page.locator("#ajustes-inteligencia-artificial");
  await secao.getByRole("switch", { name: "Tarefas" }).click();
  await expect(secao.getByRole("switch", { name: "Tarefas" })).toBeChecked();
  for (const tema of ["claro", "grafite"]) {
    await page.emulateMedia({
      reducedMotion: "reduce",
      colorScheme: tema === "grafite" ? "dark" : "light",
    });
    await page.evaluate(
      (modo) => document.documentElement.setAttribute("data-mc-theme", modo),
      tema,
    );
    for (const width of [1440, 768, 320]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await secao.screenshot({
        path: fileURLToPath(new URL(`ajustes-ia-${tema}-${width}.png`, destino)),
        animations: "disabled",
      });
    }
  }
});
