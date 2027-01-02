import type { Page } from "@playwright/test";
import { expect, test } from "./casca.ts";
import { envios } from "./envios.ts";

const personalizar = (page: Page) => page.getByRole("button", { name: "Personalizar painel" });
const editor = (page: Page) => page.getByRole("dialog", { name: "Personalizar painel" });
const previa = (page: Page) => page.getByRole("dialog", { name: "Prévia do desenho novo" });

async function criarEmColunas(page: Page) {
  await personalizar(page).click();
  const janela = editor(page);
  await janela.getByRole("button", { name: "Novo perfil" }).click();
  await janela.getByRole("button", { name: "Trabalho", exact: true }).click();
  await expect(janela.getByLabel("Nome do perfil")).toHaveValue("Trabalho");
  return janela;
}

test("a prévia respeita os ocultos, cancelar não grava e voltar recupera as colunas", async ({
  page,
  app,
  casca,
}) => {
  await app.abrir();
  const janela = await criarEmColunas(page);
  const tarefas = janela.getByRole("listitem").filter({ hasText: "Tarefas de hoje" });
  await tarefas.getByRole("checkbox").uncheck();
  await tarefas.getByRole("combobox").selectOption("estreita");
  await janela.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(janela).toHaveCount(0);
  const colunas = page.locator(".painel-coluna [data-bloco]");
  await expect(colunas.first()).toBeVisible();
  const ordem = () => colunas.evaluateAll((nos) => nos.map((el) => el.getAttribute("data-bloco")));
  const salva = await ordem();
  const comandos = envios(page);
  const contar = () =>
    casca === "memoria"
      ? page.evaluate(() => window.memoria.enviosPorNome.mudarPainel ?? 0)
      : comandos.filter((pedido) => pedido.command === "mudarPainel").length;
  const antes = await contar();
  const abrir = async () => {
    await personalizar(page).click();
    await janela.getByRole("button", { name: "Usar o desenho novo" }).click();
    await expect(previa(page)).toBeVisible();
  };
  await abrir();
  await expect(previa(page).getByText("Seu dia", { exact: true })).toBeVisible();
  await expect(previa(page).getByText("Tarefas de hoje")).toHaveCount(0);
  await expect(previa(page).locator(".bloco-registrado")).toHaveCount(0);
  await previa(page).getByRole("button", { name: "Cancelar" }).click();
  await expect(personalizar(page)).toBeFocused();
  expect(await contar()).toBe(antes);
  expect(await ordem()).toEqual(salva);

  await abrir();
  await previa(page).getByRole("button", { name: "Usar o desenho novo" }).click();
  await expect(previa(page)).toHaveCount(0);
  expect(await contar()).toBe(antes + 1);
  await page.reload();
  await expect(page.locator(".painel.panorama")).toBeVisible();
  await expect(page.locator('[data-bloco="tarefas"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Escolher perfil: Desenho novo" }).click();
  const lista = page.getByRole("dialog", { name: "Perfis do painel" });
  await expect(lista.getByRole("listitem")).toHaveCount(2);
  await expect(lista.getByText("Desenho novo")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await personalizar(page).click();
  await expect(janela.getByLabel("Nome do perfil")).toHaveCount(0);
  await expect(janela.getByRole("button", { name: /Excluir|Restaurar/ })).toHaveCount(0);
  await expect(janela.getByRole("combobox")).toHaveCount(0);
  await tarefas.getByRole("checkbox").check();
  await janela.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(janela).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.painel.panorama [data-bloco="tarefas"]')).toBeVisible();
  await personalizar(page).click();
  await janela.getByRole("button", { name: "Voltar à minha arrumação" }).click();
  await expect(colunas.first()).toBeVisible();
  expect(await ordem()).toEqual(salva);
  await personalizar(page).click();
  await expect(janela.getByLabel("Nome do perfil")).toHaveValue("Trabalho");
  await expect(tarefas.getByRole("checkbox")).not.toBeChecked();
  await expect(tarefas.getByRole("combobox")).toHaveValue("estreita");
});

test("sem a arrumação anterior, voltar abre a lista e espera pela escolha", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "memoria", "Simula o perfil excluído pela versão anterior.");
  await app.abrir();
  const janela = await criarEmColunas(page);
  await janela.getByRole("button", { name: "Usar o desenho novo" }).click();
  await previa(page).getByRole("button", { name: "Usar o desenho novo" }).click();
  await expect(page.locator(".painel.panorama")).toBeVisible();
  await page.evaluate(() => {
    const dados = JSON.parse(sessionStorage.getItem("roteiro") ?? "{}");
    const estado = JSON.parse(dados.perfisDoPainel.state);
    estado.profiles = estado.profiles.filter(
      (perfil: { name: string }) => perfil.name !== "Trabalho",
    );
    dados.perfisDoPainel.state = JSON.stringify(estado);
    sessionStorage.setItem("roteiro", JSON.stringify(dados));
  });
  await page.reload();
  await personalizar(page).click();
  await janela.getByRole("button", { name: "Voltar à minha arrumação" }).click();
  const lista = page.getByRole("dialog", { name: "Perfis do painel" });
  await expect(lista.getByRole("listitem")).toHaveCount(1);
  expect(await page.evaluate(() => window.memoria.enviosPorNome.mudarPainel ?? 0)).toBe(0);
  await lista.getByRole("button", { name: /Visão geral/ }).click();
  await expect(page.locator('.painel-coluna [data-bloco="tarefas"]')).toBeVisible();
});

test("com 50 perfis, a troca explica o limite sem substituir nenhum", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "memoria", "Conta sintética no limite de perfis.");
  await app.abrir();
  await page.evaluate(() => {
    const dados = JSON.parse(sessionStorage.getItem("roteiro") ?? "{}");
    const profiles = Array.from({ length: 50 }, (_, i) => ({
      id: `01990000-0000-7000-8000-0000000001${i.toString().padStart(2, "0")}`,
      name: `Perfil ${i + 1}`,
      blocks: [{ id: "tarefas", visible: true, size: "larga" }],
      defaults: [],
    }));
    dados.perfisDoPainel = {
      version: 2,
      state: JSON.stringify({ selected: profiles[0]?.id, profiles }),
    };
    sessionStorage.setItem("roteiro", JSON.stringify(dados));
  });
  await page.reload();
  await personalizar(page).click();
  await expect(editor(page).getByRole("button", { name: "Usar o desenho novo" })).toBeDisabled();
  await expect(
    editor(page).getByText("Exclua um dos 50 perfis para usar o desenho novo."),
  ).toBeVisible();
  expect(await page.evaluate(() => window.memoria.enviosPorNome.mudarPainel ?? 0)).toBe(0);
});

test("um conflito na prévia mantém a edição do outro aparelho ao confirmar o desenho", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "As duas janelas usam a mesma conta no serviço.");
  await app.abrir();
  const janela = await criarEmColunas(page);
  await janela.getByRole("button", { name: "Usar o desenho novo" }).click();
  const outra = await page.context().newPage();
  try {
    await outra.goto("/");
    await personalizar(outra).click();
    await editor(outra).getByLabel("Nome do perfil").fill("Oficina");
    await editor(outra).getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(editor(outra)).toHaveCount(0);
    await previa(page).getByRole("button", { name: "Usar o desenho novo" }).click();
    await expect(previa(page).getByRole("alert")).toContainText("Escolha qual versão manter");
    await previa(page).getByRole("button", { name: "Usar minha versão" }).click();
    await expect(page.locator(".painel.panorama")).toBeVisible();
    await personalizar(page).click();
    await janela.getByRole("button", { name: "Voltar à minha arrumação" }).click();
    await expect(page.getByRole("button", { name: "Escolher perfil: Oficina" })).toBeVisible();
  } finally {
    await outra.close();
  }
});

test("cria um perfil, escolhe os blocos e conserva a seleção", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("button", { name: "Personalizar painel" }).click();
  const janela = page.getByRole("dialog", { name: "Personalizar painel" });
  await expect(janela.getByRole("button", { name: "Excluir" })).toBeDisabled();
  await expect(janela.getByRole("button", { name: "Excluir" })).toHaveAttribute(
    "title",
    "O último perfil não pode ser excluído.",
  );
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
  test(`a ordem salva aparece desde a abertura com a releitura ${caso}`, async ({
    page,
    app,
    casca,
  }) => {
    test.skip(casca !== "next", "A página vem do servidor e a releitura passa pela API.");
    await page.setViewportSize({ width: 1440, height: 900 });
    await app.abrir();
    await expect(page.locator(".painel.panorama")).toBeVisible();
    const janela = await criarEmColunas(page);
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
  });
}

for (const desconectado of [false, true]) {
  test(`cria, organiza e troca duas vezes ${desconectado ? "sem rede" : "com rede"}`, async ({
    page,
    app,
    casca,
  }) => {
    test.skip(desconectado && casca !== "next", "A queda de rede passa pela API.");
    await app.abrir();
    await expect(personalizar(page)).toBeEnabled();
    const comandos = envios(page);
    if (desconectado) await page.context().setOffline(true);
    try {
      const janela = await criarEmColunas(page);
      await janela.getByLabel("Nome do perfil").fill("Oficina");
      const blocos = janela.locator(".perfis-blocos li");
      const primeiro = blocos.first();
      const nome = await primeiro.locator("strong").innerText();
      await primeiro.getByRole("checkbox").uncheck();
      await primeiro.getByRole("combobox").selectOption("estreita");
      await primeiro.getByRole("button", { name: /^Descer / }).click();
      await janela.getByRole("button", { name: "Salvar", exact: true }).click();
      await expect(janela).toHaveCount(0);
      for (const [antes, depois] of [
        ["Oficina", "Visão geral"],
        ["Visão geral", "Oficina"],
      ] as const) {
        await page.getByRole("button", { name: `Escolher perfil: ${antes}` }).click();
        const lista = page.getByRole("dialog", { name: "Perfis do painel" });
        await lista.getByRole("button", { name: depois }).click();
        await expect(lista).toHaveCount(0);
      }
      await expect(page.getByRole("button", { name: "Escolher perfil: Oficina" })).toBeVisible();
      if (desconectado) {
        expect(comandos.filter((pedido) => pedido.command === "mudarPainel")).toHaveLength(0);
        const recebido = page.waitForResponse("**/api/v1/comandos");
        await page.context().setOffline(false);
        expect((await recebido).ok()).toBe(true);
        await expect(page.getByText("Aguardando conexão", { exact: true })).toHaveCount(0);
      }
      await page.reload();
      await expect(page.getByRole("button", { name: "Escolher perfil: Oficina" })).toBeVisible();
      await personalizar(page).click();
      await expect(blocos.nth(1).locator("strong")).toHaveText(nome);
      await expect(blocos.nth(1).getByRole("checkbox")).not.toBeChecked();
      await expect(blocos.nth(1).getByRole("combobox")).toHaveValue("estreita");
    } finally {
      if (desconectado) await page.context().setOffline(false);
    }
  });
}

test("a volta da rede preserva o trabalho local e oferece a versão realmente editada fora", async ({
  page,
  app,
  casca,
  browser,
  baseURL,
}) => {
  test.skip(casca !== "next", "Dois aparelhos com redes independentes.");
  await app.abrir();
  const other = await browser.newContext({
    storageState: await page.context().storageState(),
    baseURL: baseURL ?? page.url(),
  });
  try {
    const second = await other.newPage();
    await second.goto("/");
    await personalizar(second).click();
    await personalizar(page).click();
    await page.context().setOffline(true);
    await editor(page).getByLabel("Nome do perfil").fill("Local");
    await editor(page).getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(editor(page)).toHaveCount(0);
    await editor(second).getByLabel("Nome do perfil").fill("Remoto");
    await editor(second).getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(editor(second)).toHaveCount(0);
    await page.context().setOffline(false);
    await expect(page.getByText(/Escolha qual versão manter/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Escolher perfil: Local" })).toBeVisible();
    await page.getByRole("button", { name: "Usar versão atual" }).click();
    await expect(page.getByRole("button", { name: "Escolher perfil: Remoto" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: "Escolher perfil: Remoto" })).toBeVisible();
  } finally {
    await page.context().setOffline(false);
    await other.close();
  }
});

test("se a confirmação de criação se perder, a edição seguinte não duplica o perfil", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "O serviço aplica a operação antes da interrupção.");
  await app.abrir();
  const requests = envios(page);
  await app.perderProximaResposta();
  const dialog = await criarEmColunas(page);
  await expect(dialog.getByRole("alert")).toContainText("Perfis ainda não enviados");
  await dialog.getByLabel("Nome do perfil").fill("Ateliê");
  await dialog.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(personalizar(page)).toBeEnabled();
  const ids = requests
    .filter((item) => item.command === "mudarPainel")
    .map((item) => item.operation_id);
  expect(ids).toHaveLength(3);
  expect(ids[1]).toBe(ids[0]);
  expect(ids[2]).not.toBe(ids[0]);
  await page.reload();
  await page.getByRole("button", { name: "Escolher perfil: Ateliê" }).click();
  const list = page.getByRole("dialog", { name: "Perfis do painel" });
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await expect(list.getByText("Trabalho")).toHaveCount(0);
});

test("usar minha versão recupera o perfil excluído no outro aparelho durante a edição", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "As duas janelas usam o mesmo serviço.");
  await app.abrir();
  const dialog = await criarEmColunas(page);
  await dialog.getByLabel("Nome do perfil").fill("Ateliê");
  const other = await page.context().newPage();
  await other.goto("/");
  await personalizar(other).click();
  await expect(editor(other).getByLabel("Nome do perfil")).toHaveValue("Trabalho");
  await editor(other).getByRole("button", { name: "Excluir", exact: true }).click();
  await expect(editor(other)).toHaveCount(0);
  await other.close();
  await page.evaluate(() => window.dispatchEvent(new Event("perfis-do-painel-atualizados")));
  await expect(page.locator(".perfis-controles button").first()).toContainText("Visão geral");
  await dialog.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveCount(1);
  await expect(dialog.getByLabel("Nome do perfil")).toHaveValue("Ateliê");
  await dialog.getByRole("button", { name: "Usar minha versão" }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "Escolher perfil: Ateliê" }).click();
  const list = page.getByRole("dialog", { name: "Perfis do painel" });
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await expect(list.getByText("Visão geral")).toBeVisible();
});
