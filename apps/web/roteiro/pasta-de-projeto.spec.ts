import { fileURLToPath } from "node:url";
import { expect, test } from "./casca.ts";

const imagem = fileURLToPath(new URL("../tests/fixtures/imagem-larga.png", import.meta.url));

test("a pasta abre e fecha pelo teclado e permite escolher e remover a capa", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "O projeto e a guarda são da casca web.");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await app.abrir();
  await page.getByRole("link", { name: "Projetos", exact: true }).click();
  await page.getByRole("button", { name: "Novo projeto" }).click();
  const criacao = page.getByRole("dialog", { name: "Novo projeto" });
  await criacao.getByLabel("Nome do projeto").fill("Projeto sintético");
  await criacao.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("heading", { name: "Projeto sintético" })).toBeVisible();
  await page.getByRole("button", { name: "‹ Todos os projetos" }).click();
  const pasta = page.getByRole("button", { name: /Pasta Projeto sintético/ });
  await pasta.focus();
  await page.keyboard.press("Enter");
  await expect(pasta).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: "Abrir projeto Projeto sintético" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pasta).toHaveAttribute("aria-expanded", "false");
  await expect(pasta).toBeFocused();
  await page.keyboard.press("Space");
  await page.getByRole("button", { name: "Abrir projeto Projeto sintético" }).click();
  await page.getByRole("button", { name: "Escolher capa" }).click();
  const recorte = page.getByRole("dialog", { name: "Capa do projeto" });
  await recorte.getByLabel("Escolher imagem JPEG ou PNG").setInputFiles(imagem);
  await expect(recorte.getByRole("img", { name: "Prévia do recorte" })).toBeVisible();
  await recorte.getByRole("button", { name: "Aplicar recorte" }).click();
  await expect(recorte).toBeHidden();
  await expect(page.locator(".projetos-pasta-capa img")).toHaveAttribute("src", /^data:image\//);
  await page.getByRole("button", { name: "Remover capa" }).click();
  await expect(page.locator(".projetos-pasta-capa img")).toHaveCount(0);
});

test("o histórico mostra destinatário e link somente enquanto há acesso", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "O histórico depende da leitura online do serviço.");
  let acessivel = true;
  await page.route("**/api/v1/consultas/historicoDeDelegacoesDoProjeto", (rota) =>
    rota.fulfill({
      json: {
        data: {
          continuar: null,
          itens: [
            {
              id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0d02",
              dia: "2026-12-27",
              pessoas: acessivel ? ["Pessoa sintética"] : null,
              url: acessivel ? "https://app.clickup.com/t/tarefa-sintetica" : null,
            },
          ],
        },
      },
    }),
  );
  await app.abrir();
  await page.getByRole("link", { name: "Projetos", exact: true }).click();
  await page.getByRole("button", { name: "Novo projeto" }).click();
  const criacao = page.getByRole("dialog", { name: "Novo projeto" });
  await criacao.getByLabel("Nome do projeto").fill("Projeto sintético");
  await criacao.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByText(/Delegada em/)).toContainText("Pessoa sintética");
  await expect(page.getByRole("link", { name: "Abrir no ClickUp" })).toBeVisible();
  acessivel = false;
  await page.getByRole("button", { name: "‹ Todos os projetos" }).click();
  await page.getByRole("button", { name: /Pasta Projeto sintético/ }).click();
  await page.getByRole("button", { name: "Abrir projeto Projeto sintético" }).click();
  await expect(page.getByText(/Delegada em/)).toBeVisible();
  await expect(page.getByText("Pessoa sintética")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Abrir no ClickUp" })).toHaveCount(0);
});

for (const largura of [320, 1440]) {
  for (const tema of ["claro", "grafite"] as const) {
    test(`ações dos blocos do projeto cabem em ${largura}, ${tema}`, async ({
      page,
      app,
      casca,
    }) => {
      test.skip(casca !== "next", "O projeto é criado na casca web.");
      await page.setViewportSize({ width: largura, height: 900 });
      await app.abrir();
      await page.evaluate(
        (valor) => document.documentElement.setAttribute("data-mc-theme", valor),
        tema,
      );
      await page.getByRole("link", { name: "Projetos", exact: true }).click();
      await page.getByRole("button", { name: "Novo projeto" }).click();
      const criacao = page.getByRole("dialog", { name: "Novo projeto" });
      await criacao.getByLabel("Nome do projeto").fill("Projeto sintético");
      await criacao.getByRole("button", { name: "Salvar" }).click();
      await expect(page.getByRole("heading", { name: "Projeto sintético" })).toBeVisible();
      const itens = page.locator(".projetos-itens");
      await expect(itens.getByRole("button", { name: "Vincular", exact: true })).toBeVisible();
      const medidas = await page
        .locator(".projetos-pagina .bloco:has(.bloco-acao > .botao)")
        .evaluateAll((blocos) =>
          blocos.map((bloco) => {
            const botao = bloco.querySelector<HTMLElement>(".bloco-acao > .botao");
            if (!botao) throw new Error("Ação sem botão.");
            const caixa = bloco.getBoundingClientRect();
            const acao = botao.getBoundingClientRect();
            const texto = document.createRange();
            texto.selectNodeContents(botao);
            const conteudo = texto.getBoundingClientRect();
            return {
              titulo: bloco.querySelector("h3")?.textContent,
              cabe: acao.left >= caixa.left - 0.5 && acao.right <= caixa.right + 0.5,
              textoCabe: conteudo.left >= acao.left - 0.5 && conteudo.right <= acao.right + 0.5,
            };
          }),
        );
      expect(medidas.some((medida) => medida.titulo === "Itens ligados")).toBe(true);
      for (const medida of medidas) {
        expect(medida.cabe, `${medida.titulo}: botão`).toBe(true);
        expect(medida.textoCabe, `${medida.titulo}: conteúdo`).toBe(true);
      }
    });
  }
}
