// capturas: mc30-01ms101cui --project=memoria --project=safari --data-de-hoje
/** Pacote do Mac em rede fechada. Só a porta do ClickUp é trocada nesta montagem. */
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { build } from "vite";
import { pastaEmMemoria } from "../../../modules/notas/tests/pasta-em-memoria.ts";
import { ponteEmMemoria } from "../../../modules/notas/tests/ponte-em-memoria.ts";
import { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";

const origem = "https://moldura.invalid";
const arquivos = new Map<string, string | Buffer>();
test.beforeAll(async () => {
  const pacote = await build({
    configFile: fileURLToPath(new URL("../../mac/vite.local.ts", import.meta.url)),
    plugins: [
      {
        name: "clickup-em-memoria",
        enforce: "pre",
        transform(code, id) {
          if (!id.endsWith("/local/pagina/principal.tsx")) return;
          return (
            'import { clickUpInMemory } from "../tela/clickup-memoria.tsx";\n' +
            code.replace("<TelaLocal dados={dados}", "<TelaLocal dados={clickUpInMemory(dados)}")
          );
        },
      },
    ],
    build: { write: false },
    logLevel: "error",
  });
  for (const parte of Array.isArray(pacote) ? pacote : [pacote]) {
    if (!("output" in parte)) continue;
    for (const item of parte.output)
      arquivos.set(
        `/${item.fileName}`,
        item.type === "chunk" ? item.code : Buffer.from(item.source),
      );
  }
});

const botao = (p: Page | Locator, name: string) => p.getByRole("button", { name, exact: true });
const link = (p: Page, name: string) => p.getByRole("link", { name, exact: true });
const erros: string[] = [];

async function abrir(page: Page, tema: "claro" | "grafite" = "claro", mode = "") {
  erros.length = 0;
  page.setDefaultTimeout(7000);
  const disco = armazemDoMac();
  const pasta = pastaEmMemoria();
  pasta.situar("disponivel");
  pasta.porFora.escrever("Roteiro.md", "Levar o mapa e as aquarelas.");
  const ponte = ponteEmMemoria(pasta, new EventTarget());
  await page.setViewportSize({ width: 1400, height: 820 });
  await page.emulateMedia({
    colorScheme: tema === "grafite" ? "dark" : "light",
    reducedMotion: "reduce",
  });
  page.on("pageerror", (e) =>
    erros.push(e.message.includes("teste-efemero-") ? "marcador em erro" : e.message),
  );
  page.on("console", (message) => {
    if (message.text().includes("teste-efemero-")) erros.push("marcador no console");
  });
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    const body = arquivos.get(url.pathname);
    if (url.origin !== origem || !body) {
      erros.push("pedido fora do pacote");
      return route.abort();
    }
    const contentType = url.pathname.endsWith(".html")
      ? "text/html; charset=utf-8"
      : url.pathname.endsWith(".css")
        ? "text/css"
        : url.pathname.endsWith(".svg")
          ? "image/svg+xml"
          : "application/javascript";
    return route.fulfill({ body, contentType });
  });
  await page.exposeFunction(
    "pedido",
    async (mensagem: {
      type: string;
      caminho?: string;
      action: string;
      revisao: string;
      mudancas: Parameters<typeof disco.porta.gravar>[1];
    }) => {
      const contract = "ponte-mac/v1";
      if (JSON.stringify(mensagem).includes("teste-efemero-"))
        erros.push("marcador na ponte comum");
      if (mensagem.type === "copiaLocal" && mensagem.action === "estado")
        return {
          contract,
          ok: true,
          data: {
            pasta: null,
            ultima: null,
            chaveConfirmada: false,
            emAndamento: false,
            erro: null,
          },
        };
      if (mensagem.type === "fotos" && mensagem.action === "ler")
        return { contract, ok: true, data: null };
      if (mensagem.type === "notas") {
        if (mensagem.action === "parar") return { contract, ok: true, data: null };
        return ponte.canal.postMessage(mensagem);
      }
      if (mensagem.action === "motorLer")
        return { contract, ok: true, data: { ...(await disco.porta.carregar()), proxima: null } };
      if (mensagem.action !== "motorGravar") {
        erros.push(mensagem.action);
        throw new Error(mensagem.action);
      }
      const revisao = await disco.porta.gravar(mensagem.revisao, mensagem.mudancas);
      return { contract, ok: true, data: { revisao } };
    },
  );
  await page.addInitScript(() => {
    const ponte = { postMessage: (message: unknown) => Reflect.get(window, "pedido")(message) };
    Object.assign(window, { webkit: { messageHandlers: { ponte } } });
  });
  await page.clock.setFixedTime(new Date("2027-01-16T14:00:00Z"));
  await page.goto(`${origem}/index.html?${mode}`);

  // A mesma montagem serve antes e depois da junção com a primeira abertura.
  const skip = botao(page, "Pular configuração");
  const menu = page.locator(".menu-assinatura");
  await expect(skip.or(menu)).toBeVisible();
  if (await skip.isVisible()) await skip.click();
  await expect(menu).toBeVisible();
  await page.context().setOffline(true);
}
const title = "Revisar a capa do catálogo";
const markerFree = async (page: Page) =>
  page.evaluate(() => {
    const marker = "teste-efemero-";
    return ![
      location.href,
      document.documentElement.outerHTML,
      JSON.stringify(localStorage),
      JSON.stringify(sessionStorage),
      JSON.stringify(history.state),
      ...Array.from(
        document.querySelectorAll("input,textarea"),
        (el) => (el as HTMLInputElement).value,
      ),
    ].some((text) => text?.includes(marker));
  });
test.afterEach(async ({ page }) => {
  expect(erros).toEqual([]);
  if (!page.isClosed() && page.url().startsWith(origem)) expect(await markerFree(page)).toBe(true);
});
async function paste(page: Page) {
  const field = page.locator("#cu-key");
  await expect(field).toHaveAttribute("type", "password");
  await expect(field).toHaveAttribute("autocomplete", "off");
  await field.focus();
  expect(
    await field.evaluate((input) => {
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", {
        value: {
          getData: (type: string) =>
            type === "text/plain" ? `teste-efemero-${crypto.randomUUID()}` : "",
        },
      });
      input.dispatchEvent(event);
      return event.defaultPrevented && !(input as HTMLInputElement).value;
    }),
  ).toBe(true);
}
async function flags(page: Page, changes: Record<string, boolean> = {}) {
  return page.evaluate((values) => {
    const { connects, confirmations, attempts } = Object.assign(
      Reflect.get(window, "clickUpTrial"),
      values,
    );
    return { connects, confirmations, attempts };
  }, changes);
}
async function settings(page: Page) {
  await link(page, "Ajustes").click();
  await botao(page, "ClickUp").click();
  await expect(page.locator(".cu-local h1")).toHaveText("ClickUp");
}
async function edit(page: Page) {
  await page.locator("#tarefas").getByText(title, { exact: true }).click();
  await botao(page, "Alterar no ClickUp").click();
  await page.getByLabel("Situação no ClickUp", { exact: true }).selectOption("Em andamento");
  await botao(page, "Revisar mudança").click();
  await expect(botao(page, "Salvar no ClickUp")).toBeEnabled();
  expect((await flags(page)).attempts).toBe(0);
}

for (const theme of ["claro", "grafite"] as const) {
  async function shot(page: Page, name: string) {
    expect(await markerFree(page)).toBe(true);
    await expect(page.locator("body")).not.toContainText("Mensagem interna descartável");
    const overflow = await page.evaluate(async () => {
      await document.fonts.ready;
      return Array.from(document.querySelectorAll("body, main, .cu-local, .cu-key, dialog[open]"))
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.className);
    });
    expect(overflow).toEqual([]);
    const misaligned = await page.evaluate(() => {
      const overlay = document.querySelector("dialog.confirmacao[open]");
      const pairs = overlay?.querySelector(".confirmacao-pares")?.getBoundingClientRect();
      const messages = overlay?.querySelectorAll(
        ".confirmacao-erro, .confirmacao-irreversivel, .confirmacao-recado p",
      );
      if (!pairs || !messages) return [];
      return Array.from(messages)
        .filter((el) => Math.abs(el.getBoundingClientRect().left - pairs.left) > 1)
        .map((el) => el.className);
    });
    expect(misaligned).toEqual([]);
    if (process.env.CAPTURAS)
      await page.screenshot({
        animations: "disabled",
        path: `../../test-results/fidelidade/moldura/${test.info().project.name}-${theme}-${name}.png`,
      });
  }
  test(`ClickUp · ${theme} · colar, recusa, troca e saída sem rascunho`, async ({ page }) => {
    await abrir(page, theme, "reject");
    await link(page, "Ajustes").click();
    await expect(botao(page, "ClickUp")).toBeVisible();
    await shot(page, "01-ajustes");
    await botao(page, "ClickUp").press("Space");
    await expect(page.locator("#cu-key")).toBeVisible();
    await shot(page, "02-chave");
    await paste(page);
    await expect(page.locator(".cu-key [role=alert]")).toContainText("recusou");
    await expect(page.locator("#cu-key")).toHaveValue("");
    await shot(page, "03-recusada");
    await botao(page, "Ajustes").click();
    await expect(botao(page, "ClickUp")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#cu-key")).toHaveValue("");
    await expect(page.locator(".cu-key [role=alert]")).toHaveCount(0);
    await flags(page, { reject: false });
    await paste(page);
    await expect(page.locator("#cu-key")).toHaveCount(0);
    await expect(page.getByRole("switch", { name: "Identidade" })).toBeChecked();
    await botao(page, "Trocar chave").click();
    await expect(page.locator("#cu-key")).toHaveValue("");
    await paste(page);
    await expect(botao(page, "Trocar chave")).toBeVisible();
    expect(await flags(page)).toEqual({ connects: 3, attempts: 0, confirmations: 0 });
  });
  test(`ClickUp · ${theme} · sem rede, sem envio e sem texto de erro da porta`, async ({
    page,
  }) => {
    await abrir(page, theme, "offline");
    await settings(page);
    await paste(page);
    await expect(page.locator(".cu-key [role=alert]")).toContainText("Sem internet");
    await shot(page, "04-sem-internet");
    expect((await flags(page)).attempts).toBe(0);
  });
  test(`ClickUp · ${theme} · carga e limite, listas e grupos com teclado`, async ({ page }) => {
    await abrir(page, theme, "loading");
    await settings(page);
    await expect(page.locator(".cu-state")).toContainText("24 recebidas");
    await shot(page, "05-trazendo");
    await flags(page, { loading: false, waiting: true });
    await expect(page.locator(".cu-state")).toContainText("pausa");
    await expect(botao(page, "Atualizar agora")).toBeDisabled();
    await shot(page, "06-limite");
    await flags(page, { waiting: false });
    await expect(page.locator(".cu-state")).toContainText("2 tarefas");
    await shot(page, "07-listas");
    const chosen = page.getByRole("switch", { name: "Identidade" });
    await chosen.press("Space");
    await expect(chosen).not.toBeChecked();
    await expect(page.locator(".cu-state")).toContainText("1 tarefa");
    await page.setViewportSize({ width: 900, height: 600 });
    await shot(page, "08-estreita");
    await page.getByText("Agrupar situações").click();
    await page
      .locator(".cu-local")
      .getByLabel("A fazer", { exact: true })
      .selectOption("in_progress");
    await expect(page.locator(".cu-local").getByLabel("A fazer", { exact: true })).toHaveValue(
      "in_progress",
    );
    await botao(page, "Ver tarefas").click();
    await expect(
      page.locator("#tarefas").getByText("Preparar o catálogo para impressão"),
    ).toBeVisible();
    await expect(page.locator("#tarefas").getByText(title)).toHaveCount(0);
    await shot(page, "09-filtrada");
  });
  for (const [mode, match, file] of [
    ["none", "Nenhuma tarefa atribuída", "10-vazia"],
    ["denied", "Sem acesso", "11-sem-acesso"],
    ["revoked", "Acesso interrompido", "12-revogada"],
  ] as const)
    test(`ClickUp · ${theme} · ${mode}`, async ({ page }) => {
      await abrir(page, theme, mode);
      await settings(page);
      await expect(page.locator(".cu-local")).toContainText(match);
      if (mode === "denied")
        await expect(page.getByRole("switch", { name: /Editorial/ })).toBeDisabled();
      await shot(page, file);
    });
  test(`ClickUp · ${theme} · desligar sem perder tarefas`, async ({ page }) => {
    await abrir(page, theme, "ready");
    await settings(page);
    await botao(page, "Desconectar").click();
    const dialog = page.getByRole("dialog", { name: "Desconectar do ClickUp" });
    await expect(botao(dialog, "Cancelar")).toBeFocused();
    await shot(page, "13-desconectar");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await botao(page, "Desconectar").click();
    await botao(dialog, "Desconectar").click();
    await expect(page.locator(".cu-local")).toContainText("Conta desconectada");
    await shot(page, "14-desconectada");
    await link(page, "Tarefas").click();
    await expect(page.locator("#tarefas")).toContainText("Desatualizada");
    await expect(botao(page, "Buscar no ClickUp")).toHaveCount(0);
    await shot(page, "15-desatualizada");
    await page.locator("#tarefas").getByText(title, { exact: true }).click();
    await expect(page.getByRole("dialog")).toContainText("Tarefa desatualizada");
    await expect(botao(page, "Alterar no ClickUp")).toHaveCount(0);
  });
  test(`ClickUp · ${theme} · acha as ações no menu estreito e busca por identificador`, async ({
    page,
  }) => {
    await abrir(page, theme, "ready");
    await page.setViewportSize({ width: 900, height: 600 });
    await page.locator(".tarefas-filtros-abrir").click();
    await expect(botao(page, "Criar no ClickUp")).toBeVisible();
    await botao(page, "Buscar no ClickUp").click();
    await page.getByLabel("Título ou identificador").fill("c1");
    await botao(page, "Abrir pelo identificador").click();
    await expect(page.locator(".clickup-busca-detalhe h3")).toHaveText(title);
    expect((await flags(page)).attempts).toBe(0);
    await shot(page, "27-identificador");
  });
  test(`ClickUp · ${theme} · busca paginada e detalhe`, async ({ page }) => {
    await abrir(page, theme, "ready");
    await expect(page.locator("#filtros-tarefas")).toContainText("Buscar no ClickUp");
    if (await page.locator(".tarefas-filtros-abrir").isVisible())
      await page.locator(".tarefas-filtros-abrir").click();
    await expect(botao(page, "Buscar no ClickUp")).toBeVisible();
    await expect(page.locator(".tarefas-procedencia").first()).toContainText("ClickUp");
    await shot(page, "16-tarefas");
    await botao(page, "Buscar no ClickUp").click();
    await page.getByLabel("Título ou identificador").fill("catálogo");
    await botao(page, "Buscar pelo título").click();
    await botao(page, "Continuar buscando").click();
    await expect(page.locator(".clickup-busca-item")).toHaveCount(2);
    const field = page.getByLabel("Título ou identificador");
    const searchBox = await field.boundingBox();
    const resultBox = await page.locator(".clickup-busca-item").first().boundingBox();
    expect(searchBox?.width).toBeCloseTo(resultBox?.width ?? 0, 0);
    await shot(page, "17-busca");
    await page.locator(".clickup-busca-item").first().click();
    await expect(page.locator(".clickup-busca-detalhe h3")).toHaveText(title);
    await shot(page, "18-consulta");
    expect((await flags(page)).attempts).toBe(0);
  });
  test(`ClickUp · ${theme} · mostra conta e destino antes de alterar`, async ({ page }) => {
    await abrir(page, theme, "ready");
    await edit(page);
    const review = page.locator("dialog.confirmacao");
    await expect(review).toContainText("Estúdio Ipê");
    await expect(review).toContainText("Design / Identidade");
    await expect(review).toContainText("Em andamento");
    await shot(page, "19-confirmar");
    await botao(page, "Salvar no ClickUp").click();
    await expect(page.locator(".confirmacao-recado")).toContainText("alteração foi feita");
    expect((await flags(page)).confirmations).toBe(1);
    await shot(page, "20-confirmada");
  });
  test(`ClickUp · ${theme} · sem resposta clara, não repete o pedido`, async ({ page }) => {
    await abrir(page, theme, "lost");
    await edit(page);
    await botao(page, "Salvar no ClickUp").click();
    await expect(page.locator(".confirmacao-recado")).toContainText("Estamos conferindo");
    await expect(botao(page, "Salvar no ClickUp")).toHaveCount(0);
    await shot(page, "21-conferindo");
    expect(await flags(page)).toEqual({ connects: 0, attempts: 1, confirmations: 1 });
  });
  test(`ClickUp · ${theme} · criação só depois de confirmar`, async ({ page }) => {
    await abrir(page, theme, "ready");
    await expect(page.locator("#filtros-tarefas")).toContainText("Criar no ClickUp");
    if (await page.locator(".tarefas-filtros-abrir").isVisible())
      await page.locator(".tarefas-filtros-abrir").click();
    await botao(page, "Criar no ClickUp").click();
    await page
      .getByLabel("Conta, espaço e lista")
      .selectOption({ label: "Estúdio Ipê · Design / Identidade" });
    await page
      .getByRole("dialog")
      .getByLabel("Título", { exact: true })
      .fill("Escolher o papel do catálogo");
    await botao(page, "Revisar").click();
    await expect(botao(page, "Criar tarefa no ClickUp")).toBeEnabled();
    expect((await flags(page)).attempts).toBe(0);
    await shot(page, "22-criar");
    await botao(page, "Criar tarefa no ClickUp").click();
    await expect(page.locator(".confirmacao-recado")).toContainText("alteração foi feita");
    expect((await flags(page)).confirmations).toBe(1);
  });
  test(`ClickUp · ${theme} · comentário separado da anotação`, async ({ page }) => {
    await abrir(page, theme, "ready");
    await page.locator("#tarefas").getByText(title, { exact: true }).click();
    await botao(page, "Comentário e anotação").click();
    await page
      .getByLabel("Comentário", { exact: true })
      .filter({ visible: true })
      .last()
      .fill("A capa está pronta para revisar.");
    await botao(page, "Revisar").click();
    await expect(botao(page, "Publicar comentário")).toBeEnabled();
    expect((await flags(page)).attempts).toBe(0);
    await shot(page, "23-comentar");
    await botao(page, "Publicar comentário").click();
    await expect(page.locator(".confirmacao-recado")).toContainText("alteração foi feita");
    expect((await flags(page)).confirmations).toBe(1);
  });

  test(`ClickUp · ${theme} · quadro conserva a origem e não move quando o acesso cai`, async ({
    page,
  }) => {
    await abrir(page, theme, "revoked");
    await botao(page, "Quadro").click();
    const card = page.locator(".quadro-cartao").filter({ hasText: title });
    await expect(card).toContainText("ClickUp");
    await expect(card).toContainText("Desatualizada");
    const handle = botao(card, `Mover ${title}`);
    await handle.press("Space");
    await handle.press("ArrowRight");
    await handle.press("Space");
    await expect(page.locator("#tarefas")).toContainText("Confira a conexão em Ajustes");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect((await flags(page)).attempts).toBe(0);
    await shot(page, "24-quadro");
  });
  test(`ClickUp · ${theme} · sem internet ao confirmar uma mudança`, async ({ page }) => {
    await abrir(page, theme, "ready");
    await edit(page);
    await flags(page, { offline: true });
    await botao(page, "Salvar no ClickUp").click();
    await expect(page.locator("dialog.confirmacao")).toContainText("Sem internet");
    expect((await flags(page)).confirmations).toBe(0);
    await shot(page, "25-sem-envio");
  });
  test(`ClickUp · ${theme} · confirma a conta e cancela a proposta`, async ({ page }) => {
    await abrir(page, theme, "ready");
    await settings(page);
    await botao(page, "Conectar outra conta").click();
    await paste(page);
    const selector = page.getByLabel("Conta do ClickUp", { exact: true });
    await expect(selector.locator("option:checked")).toHaveText("Oficina");
    await selector.selectOption({ label: "Estúdio Ipê" });
    await expect(page.locator(".cu-local header")).toContainText("Estúdio Ipê");
    await expect(page.locator(".cu-state")).toContainText("2 tarefas");
    await shot(page, "26-contas");
    await botao(page, "Ver tarefas").click();
    await edit(page);
    await botao(page.locator("dialog.confirmacao"), "Cancelar").click();
    await expect(botao(page, "Salvar no ClickUp")).toHaveCount(0);
    expect((await flags(page)).attempts).toBe(0);
  });
}

