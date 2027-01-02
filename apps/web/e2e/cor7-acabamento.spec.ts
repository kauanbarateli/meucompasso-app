import { expect, test } from "@playwright/test";

test("COR7 · escolha em linha e título sem espaços cabem em 360 px", async ({ page }) => {
  await page.goto("");
  const linha = page.locator(".item-lista:not(.item-lista--compacta)").first();
  await linha.evaluate((el) => {
    (el as HTMLElement).style.width = "360px";
    const titulo = el.querySelector(".item-lista-titulo");
    if (titulo) titulo.textContent = "TAREFA".repeat(45);
  });
  const dimensoes = await linha.evaluate((el) => {
    const caixa = el.getBoundingClientRect();
    const titulo = el.querySelector(".item-lista-titulo") as HTMLElement;
    const hora = el.querySelector(".item-lista-detalhe")?.getBoundingClientRect();
    return {
      limite: caixa.right,
      horaFim: hora?.right,
      tituloFim: titulo.getBoundingClientRect().right,
      horaInicio: hora?.left,
    };
  });
  expect(dimensoes.horaFim ?? Infinity).toBeLessThanOrEqual(dimensoes.limite);
  expect(dimensoes.tituloFim).toBeLessThanOrEqual(dimensoes.horaInicio ?? 0);
  await page.getByRole("button", { name: "Criar tarefa" }).first().click();
  const escolha = page
    .getByRole("dialog", { name: "Nova tarefa" })
    .getByRole("combobox", { name: "Prazo" });
  await escolha.evaluate((el) => {
    const select = el as HTMLSelectElement;
    const texto = select.closest("p") as HTMLElement;
    texto.style.width = "360px";
    const opcao = document.createElement("option");
    opcao.value = "longo";
    opcao.textContent = "PRAZO".repeat(80);
    select.append(opcao);
    select.value = "longo";
  });
  const medida = await escolha.evaluate((el) => ({
    fim: el.getBoundingClientRect().right,
    limite: el.closest("p")?.getBoundingClientRect().right,
  }));
  expect(medida.fim).toBeLessThanOrEqual((medida.limite ?? 0) + 0.5);
});

test("COR7 · aviso dispensado antes da vez não é anunciado", async ({ page }) => {
  await page.goto("");
  const status = page.getByRole("status", { name: "Anúncios de avisos" });
  await page.getByRole("button", { name: "Criar aviso de sucesso" }).click();
  await expect(status).toHaveText("Alteração salva.");
  await page.getByRole("button", { name: "Criar aviso de atenção" }).click();
  await page.getByRole("button", { name: "Dispensar: Sincronização pendente." }).click();
  await expect(status).toHaveText("Alteração salva.");
  await page.waitForTimeout(900);
  await expect(status).toHaveText("Alteração salva.");
});

test("COR7 · dispensar outro erro não apaga o anúncio atual", async ({ page }) => {
  await page.goto("");
  const alerta = page.getByRole("alert", { name: "Erros de avisos" });
  const criar = page.getByRole("button", { name: "Criar aviso de erro" });
  await criar.click();
  await expect(alerta).toHaveText("Não foi possível salvar.");
  await criar.click();
  await page.getByRole("button", { name: "Dispensar: Não foi possível salvar." }).nth(1).click();
  expect(await alerta.textContent()).toBe("Não foi possível salvar.");
  await page.waitForTimeout(900);
  await expect(alerta).toHaveText("Não foi possível salvar.");
});

test("COR7 · ícones aceitam tamanhos 14 e 18", async ({ page, baseURL }, info) => {
  await page.goto(
    new URL(
      info.project.name === "next" ? "/isolada" : "/isolada.html",
      baseURL ?? "http://localhost",
    ).href,
  );
  for (const tamanho of [14, 18]) {
    const icone = page.getByTestId(`icone-${tamanho}`).locator("svg");
    expect(
      await icone.evaluate((el) => [
        el.getBoundingClientRect().width,
        el.getBoundingClientRect().height,
      ]),
    ).toEqual([tamanho, tamanho]);
  }
});

test("COR7 · dispensa durante preparação preserva o anúncio anterior", async ({ page }) => {
  await page.goto("");
  const status = page.getByRole("status", { name: "Anúncios de avisos" });
  await page.getByRole("button", { name: "Criar aviso de sucesso" }).click();
  await expect(status).toHaveText("Alteração salva.");
  await page.getByRole("button", { name: "Criar aviso de atenção" }).click();
  await expect(
    page.getByRole("button", { name: "Dispensar: Sincronização pendente." }),
  ).toBeVisible();
  await page.evaluate(() => {
    const regiao = document.querySelector('[aria-label="Anúncios de avisos"]');
    if (!regiao) throw new Error("Região não encontrada.");
    const observador = new MutationObserver(() => {
      if (regiao.textContent) return;
      const botao = [...document.querySelectorAll("button")].find(
        (el) => el.getAttribute("aria-label") === "Dispensar: Sincronização pendente.",
      );
      if (botao) {
        observador.disconnect();
        botao.click();
      }
    });
    observador.observe(regiao, { childList: true, subtree: true, characterData: true });
  });
  await expect(
    page.getByRole("button", { name: "Dispensar: Sincronização pendente." }),
  ).toHaveCount(0);
  await page.waitForTimeout(900);
  await expect(status).toHaveText("Alteração salva.");
});
