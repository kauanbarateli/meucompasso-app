import { expect, test } from "./casca.ts";

test("cria um perfil, escolhe os blocos e conserva a seleção", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("button", { name: "Personalizar painel" }).click();
  const janela = page.getByRole("dialog", { name: "Personalizar painel" });
  await expect(janela.getByRole("button", { name: "Excluir" })).toBeDisabled();
  await expect(janela.getByText("O último perfil não pode ser excluído.")).toBeVisible();
  await janela.getByRole("button", { name: "Novo perfil" }).click();
  await janela.getByRole("button", { name: "Trabalho", exact: true }).click();
  await expect(janela.getByLabel("Nome do perfil")).toHaveValue("Trabalho");
  const primeiro = janela.getByRole("listitem").first();
  const nome = await primeiro.locator("strong").innerText();
  await primeiro.getByRole("checkbox", { name: "Mostrar" }).uncheck();
  await janela.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(janela).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Escolher perfil: Trabalho" })).toBeVisible();
  await expect(page.getByRole("heading", { name: nome, exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Escolher perfil: Trabalho" }).click();
  await page
    .getByRole("dialog", { name: "Perfis do painel" })
    .getByRole("button", { name: /Visão geral/ })
    .click();
  await expect(page.getByRole("button", { name: "Escolher perfil: Visão geral" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Escolher perfil: Visão geral" })).toBeVisible();
});

test("reordena por teclado e anuncia a posição", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("button", { name: "Personalizar painel" }).click();
  const janela = page.getByRole("dialog", { name: "Personalizar painel" });
  const nome = await janela
    .getByRole("button", { name: /^Descer / })
    .first()
    .getAttribute("aria-label");
  if (!nome) throw new Error("Controle de reordenação sem nome.");
  const mover = janela.getByRole("button", { name: nome, exact: true });
  await mover.focus();
  await page.keyboard.press("Enter");
  await expect(janela.getByRole("status")).toContainText("posição");
  await expect(mover).toBeFocused();
});

test("edições em duas janelas pedem escolha antes de substituir a outra", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A prova usa duas janelas da mesma conta no serviço.");
  await app.abrir();
  const outra = await page.context().newPage();
  await outra.goto("/");
  for (const janela of [page, outra])
    await janela.getByRole("button", { name: "Personalizar painel" }).click();
  const primeira = page.getByRole("dialog", { name: "Personalizar painel" });
  const segunda = outra.getByRole("dialog", { name: "Personalizar painel" });
  await primeira.getByLabel("Nome do perfil").fill("Primeira versão");
  await segunda.getByLabel("Nome do perfil").fill("Minha versão");
  await primeira.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(primeira).toHaveCount(0);
  await segunda.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(segunda.getByRole("alert")).toContainText("Escolha qual versão manter");
  await segunda.getByRole("button", { name: "Usar minha versão" }).click();
  await expect(outra.getByRole("button", { name: "Escolher perfil: Minha versão" })).toBeVisible();
  await outra.close();
});

test("protege alterações do perfil antes de fechar", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("button", { name: "Personalizar painel" }).click();
  const janela = page.getByRole("dialog", { name: "Personalizar painel" });
  await janela.getByLabel("Nome do perfil").fill("Alteração ainda não salva");
  await expect(janela.getByRole("button", { name: "Novo perfil" })).toBeDisabled();
  await janela.getByRole("button", { name: "Fechar" }).click();
  await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await janela.getByRole("button", { name: "Continuar editando" }).click();
  await expect(janela.getByLabel("Nome do perfil")).toHaveValue("Alteração ainda não salva");
  await page.keyboard.press("Escape");
  await janela.getByRole("button", { name: "Descartar alterações" }).click();
  await expect(janela).toHaveCount(0);
});

test("Ajustes abre os perfis por Personalizar e por Perfil do painel", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("link", { name: /minha conta/i }).click();
  const personalizar = page.getByRole("button", { name: "Personalizar", exact: true });
  await personalizar.click();
  const gestao = page.getByRole("dialog", { name: "Personalizar painel" });
  await expect(gestao).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(gestao).toHaveCount(0);
  await expect(personalizar).toBeFocused();

  const linha = page.getByRole("button", { name: /^Perfil do painel/ });
  await expect(linha).toContainText("Visão geral");
  await linha.click();
  const perfis = page.getByRole("dialog", { name: "Perfis do painel" });
  await expect(perfis.getByRole("button", { name: /Visão geral/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(perfis).toHaveCount(0);
  await expect(linha).toBeFocused();
});

for (const caso of ["lenta", "com falha"] as const) {
  test(
    "a ordem salva aparece desde a abertura com a releitura " + caso,
    async ({ page, app, casca }) => {
      test.skip(casca !== "next", "A página vem do servidor e a releitura passa pela API.");
      await page.setViewportSize({ width: 1440, height: 900 });
      await app.abrir();
      await expect(page.locator(".painel.panorama")).toBeVisible();
      await page.getByRole("button", { name: "Personalizar painel" }).click();
      const janela = page.getByRole("dialog", { name: "Personalizar painel" });
      await janela.getByRole("button", { name: "Descer Tarefas de hoje" }).click();
      await janela.getByRole("button", { name: "Salvar", exact: true }).click();
      await expect(janela).toHaveCount(0);
      const blocos = page.locator(".painel-coluna [data-bloco]");
      await expect(blocos.first()).toBeVisible();
      const ordem = () =>
        blocos.evaluateAll((lista) => lista.map((el) => el.getAttribute("data-bloco")));
      const salva = await ordem();
      expect(salva).toContain("tarefas");

      // Detectar também uma troca transitória entre a chegada do HTML e a releitura.
      await page.addInitScript(() => {
        const observar = new MutationObserver(() => {
          if (document.querySelector(".painel.panorama")) {
            observar.disconnect();
            document.documentElement.dataset.viuPanorama = "sim";
          }
        });
        observar.observe(document, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["class"],
        });
      });
      const url = "**/api/v1/consultas/perfisDoPainel**";
      let liberar = () => {};
      const espera = new Promise<void>((resolver) => {
        liberar = resolver;
      });
      let pedidos = 0;
      await page.route(url, async (rota) => {
        pedidos++;
        if (pedidos === 1) {
          await espera;
          if (caso === "com falha") {
            await rota.fulfill({
              status: 503,
              json: { error: { code: "indisponivel", message: "Falha sintética." } },
            });
            return;
          }
        }
        await rota.continue();
      });
      try {
        await page.reload({ waitUntil: "domcontentloaded" });
        await expect.poll(() => pedidos).toBe(1);
        await expect(blocos.first()).toBeVisible();
        expect(await ordem()).toEqual(salva);
        const resposta = page.waitForResponse(url);
        liberar();
        expect((await resposta).status()).toBe(caso === "com falha" ? 503 : 200);
        if (caso === "com falha") {
          const tentar = page.getByRole("button", {
            name: /Não foi possível carregar os perfis\. Tentar novamente/,
          });
          await expect(tentar).toBeVisible();
          expect(await ordem()).toEqual(salva);
          await tentar.click();
          await expect.poll(() => pedidos).toBe(2);
        }
        await expect(page.getByRole("button", { name: /Escolher perfil:/ })).toBeEnabled();
        expect(await ordem()).toEqual(salva);
        expect(await page.locator("html").getAttribute("data-viu-panorama")).toBeNull();
      } finally {
        liberar();
        await page.unrouteAll({ behavior: "wait" });
      }
    },
  );
}
