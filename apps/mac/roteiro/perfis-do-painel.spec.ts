import { expect, type Page, test } from "@playwright/test";

test("a casca abre a gestão e lembra o perfil escolhido", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Personalizar painel" }).click();
  const janela = page.getByRole("dialog", { name: "Personalizar painel" });
  await janela.getByRole("button", { name: "Novo perfil" }).click();
  await janela.getByRole("button", { name: "Trabalho", exact: true }).click();
  await expect(janela.getByLabel("Nome do perfil")).toHaveValue("Trabalho");
  await janela.getByRole("button", { name: "Fechar" }).click();
  await expect(page.getByRole("button", { name: "Escolher perfil: Trabalho" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Escolher perfil: Trabalho" })).toBeVisible();
});

test("o recibo da fila entre criar Trabalho e salvar sua ordem não é outra edição", async ({
  page,
}, info) => {
  await page.goto("/?consumo=sim&acesso=conectado&armazem=persistente");
  await page.getByRole("button", { name: "Personalizar painel" }).click();
  const janela = page.getByRole("dialog", { name: "Personalizar painel" });
  await syncProfiles(page);
  await page.evaluate(() => window.ponteSimulada.segurarProximoEnvio());
  await janela.getByRole("button", { name: "Novo perfil" }).click();
  await janela.getByRole("button", { name: "Trabalho", exact: true }).click();
  await expect(janela.getByLabel("Nome do perfil")).toHaveValue("Trabalho");
  await expect.poll(() => page.evaluate(() => window.ponteSimulada.temEnvioSegurado())).toBe(true);
  if (process.env.CAPTURAS)
    await page.screenshot({
      path: "../../test-results/fidelidade/MS-65/mac-perfil.png",
      scale: "css",
      animations: "disabled",
    });
  await janela.getByRole("button", { name: "Descer Tarefas de hoje" }).click();
  await page.evaluate(() => window.ponteSimulada.entregarEnvio());
  await expect.poll(() => page.evaluate(() => window.ponteSimulada.tamanhoDaFila())).toBe(0);
  const versao = () =>
    page.evaluate(
      () => JSON.parse(sessionStorage.getItem("roteiro") ?? "{}").perfisDoPainel.version,
    );
  await expect.poll(versao).toBe(2);
  await page.evaluate(() => window.dispatchEvent(new Event("perfis-do-painel-atualizados")));
  await janela.getByLabel("Nome do perfil").fill("Trabalho da manhã");
  await janela.getByRole("button", { name: "Salvar", exact: true }).click();
  if (process.env.CAPTURAS && (await janela.getByRole("alert").isVisible())) {
    await page.screenshot({
      path: `../../test-results/fidelidade/MS-65/${info.project.name}-conflito.png`,
    });
  }
  await expect(janela.getByRole("alert")).toHaveCount(0);
  await expect(janela).toHaveCount(0);
  await expect.poll(versao).toBe(3);
  for (const [antes, depois, version] of [
    ["Trabalho da manhã", "Visão geral", 4],
    ["Visão geral", "Trabalho da manhã", 5],
  ] as const) {
    await expect.poll(() => page.evaluate(() => window.ponteSimulada.tamanhoDaFila())).toBe(0);
    await page.getByRole("button", { name: `Escolher perfil: ${antes}` }).click();
    const lista = page.getByRole("dialog", { name: "Perfis do painel" });
    await lista.getByRole("button", { name: depois }).click();
    await expect(lista).toHaveCount(0);
    await expect.poll(versao).toBe(version);
  }
  await expect(
    page.getByRole("button", { name: "Escolher perfil: Trabalho da manhã" }),
  ).toBeVisible();
});

// A ponte de prova só replica tarefas. Inclua o registro de perfis na cópia
// sem mexer nas versões que a tela observa. O simulador também não interpreta
// "after": no serviço esse caso usa o recibo anterior (comando.ts, seguinte).
async function syncProfiles(page: Page) {
  await page.evaluate(() => {
    type Message = {
      action?: string;
      operation?: { command: string; after: string | null; observed_version: number };
    };
    type Reply = { ok: boolean; data?: { changes?: unknown[] } };
    const { ponte } = (
      window as unknown as {
        webkit: { messageHandlers: { ponte: { postMessage(message: Message): Promise<Reply> } } };
      }
    ).webkit.messageHandlers;
    const original = ponte.postMessage;
    const read = () => JSON.parse(sessionStorage.getItem("roteiro") ?? "{}");
    ponte.postMessage = async (message) => {
      const operation = message.operation;
      if (operation?.command === "mudarPainel" && operation.after) {
        const previous = read().recibos[operation.after]?.recibo;
        if (previous?.result === "applied")
          return original({
            ...message,
            operation: { ...operation, observed_version: previous.version },
          });
      }
      const reply = await original(message);
      if (message.action === "motorReceber" && reply.ok && reply.data?.changes) {
        const current = read().perfisDoPainel;
        if (current?.state)
          reply.data.changes.push({
            type: "perfis_painel",
            entity_id: "01990000-0000-7000-8000-000000000002",
            operation: "upsert",
            version: current.version,
            fields: { state: current.state },
          });
      }
      return reply;
    };
  });
}

test("o Mac lê a cópia e envia em ordem criação, edição e ida e volta sem rede", async ({
  page,
}) => {
  await page.goto("/?consumo=sim&acesso=conectado&armazem=persistente");
  await expect(page.getByRole("button", { name: "Personalizar painel" })).toBeEnabled();
  await syncProfiles(page);
  await page.evaluate(() => {
    window.ponteSimulada.semInternet = true;
    window.dispatchEvent(new Event("focus"));
  });
  await expect(
    page.getByText(/Você pode criar, concluir e reabrir tarefas no Painel/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Personalizar painel" }).click();
  const janela = page.getByRole("dialog", { name: "Personalizar painel" });
  await janela.getByRole("button", { name: "Novo perfil" }).click();
  await janela.getByRole("button", { name: "Trabalho", exact: true }).click();
  await expect(janela.getByLabel("Nome do perfil")).toHaveValue("Trabalho");
  await janela.getByLabel("Nome do perfil").fill("Estúdio");
  await janela.getByRole("button", { name: "Descer Tarefas de hoje" }).click();
  const ordem = () => janela.locator("li strong").allTextContents();
  const salva = await ordem();
  await janela.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(janela).toHaveCount(0);
  for (const [antes, depois] of [
    ["Estúdio", "Visão geral"],
    ["Visão geral", "Estúdio"],
  ] as const) {
    await page.getByRole("button", { name: `Escolher perfil: ${antes}` }).click();
    const lista = page.getByRole("dialog", { name: "Perfis do painel" });
    await lista.getByRole("button", { name: depois }).click();
    await expect(lista).toHaveCount(0);
  }
  const fila = () => page.evaluate(() => window.ponteSimulada.tamanhoDaFila());
  await expect.poll(fila).toBe(4);
  await page.evaluate(() => {
    window.ponteSimulada.semInternet = false;
    window.dispatchEvent(new Event("focus"));
  });
  await expect.poll(fila, { timeout: 15000 }).toBe(0);
  expect(await page.evaluate(() => window.memoria.enviosPorNome.mudarPainel)).toBe(4);
  await page.reload();
  await expect(page.getByRole("button", { name: "Escolher perfil: Estúdio" })).toBeVisible();
  await page.getByRole("button", { name: "Personalizar painel" }).click();
  expect(await ordem()).toEqual(salva);
});

test("a atualização com outro nome durante a edição conserva o rascunho e oferece uma única escolha", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Personalizar painel" }).click();
  const dialog = page.getByRole("dialog", { name: "Personalizar painel" });
  await dialog.getByRole("button", { name: "Novo perfil" }).click();
  await dialog.getByRole("button", { name: "Trabalho", exact: true }).click();
  const field = dialog.getByLabel("Nome do perfil");
  await expect(field).toHaveValue("Trabalho");
  await field.fill("Local");
  // Um segundo cliente edita a mesma conta enquanto a janela continua aberta.
  const result = await page.evaluate(async () => {
    type Reply = { receipt: { result: string } };
    const { ponte } = (
      window as unknown as {
        webkit: { messageHandlers: { ponte: { postMessage(message: unknown): Promise<Reply> } } };
      }
    ).webkit.messageHandlers;
    const { perfisDoPainel: current } = JSON.parse(sessionStorage.getItem("roteiro") ?? "{}");
    const state = JSON.parse(current.state);
    for (const profile of state.profiles) {
      if (profile.id === state.selected) profile.name = "Remoto";
    }
    const response = await ponte.postMessage({
      type: "enviar",
      operation: {
        contract: "sync/v1",
        command: "mudarPainel",
        entity_id: "01990000-0000-7000-8000-000000000002",
        operation_id: "01990000-0000-7000-8000-000000000099",
        observed_version: current.version,
        after: null,
        created_at: new Date().toISOString(),
        changes: { state: { seen: current.state, next: JSON.stringify(state) } },
      },
    });
    window.dispatchEvent(new Event("perfis-do-painel-atualizados"));
    return response.receipt.result;
  });
  expect(result).toBe("applied");
  await expect(page.locator(".perfis-controles button").first()).toContainText("Remoto");
  await dialog.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveCount(1);
  await expect(dialog.getByRole("alert")).toContainText("Escolha qual versão manter");
  await expect(field).toHaveValue("Local");
  if (process.env.CAPTURAS)
    await page.screenshot({
      path: "../../test-results/fidelidade/MS-65/mac-concorrencia.png",
      scale: "css",
      animations: "disabled",
    });
  await dialog.getByRole("button", { name: "Usar versão atual" }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "Escolher perfil: Remoto" })).toBeVisible();
});
