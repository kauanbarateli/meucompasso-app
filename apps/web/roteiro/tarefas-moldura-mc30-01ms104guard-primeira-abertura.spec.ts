// capturas: mc30-01ms104guard --project=memoria --project=safari --data-de-hoje
/** Primeira abertura, com a porta de cópia em memória e disco e pasta de teste. */
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { build } from "vite";
import { pastaEmMemoria } from "../../../modules/notas/tests/pasta-em-memoria.ts";
import { ponteEmMemoria } from "../../../modules/notas/tests/ponte-em-memoria.ts";
import { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";

test.use({
  locale: "pt-BR",
  timezoneId: "America/Fortaleza",
  trace: "off",
  video: "off",
  screenshot: "off",
});
const origem = "https://moldura.invalid";
const arquivos = new Map<string, string | Buffer>();
test.beforeAll(async () => {
  const pacote = await build({
    configFile: fileURLToPath(new URL("../../mac/vite.local.ts", import.meta.url)),
    plugins: [
      {
        name: "copia-em-memoria",
        enforce: "pre",
        transform(code, id) {
          if (!id.endsWith("/local/pagina/principal.tsx")) return;
          return (
            'import { copiaEmMemoria } from "../tela/tests/copia-memoria.tsx";\n' +
            code.replace("copia={copiaDoMac()}", "copia={copiaEmMemoria()}")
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

async function abrir(page: Page, tema: "claro" | "grafite" = "claro") {
  erros.length = 0;
  const disco = armazemDoMac();
  const pasta = pastaEmMemoria();
  pasta.situar("disponivel");
  pasta.porFora.escrever("Roteiro.md", "Levar o mapa e as aquarelas.");
  const ponte = ponteEmMemoria(pasta, new EventTarget());
  await page.clock.setFixedTime(new Date("2027-01-13T12:00:00Z"));
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.emulateMedia({
    colorScheme: tema === "grafite" ? "dark" : "light",
    reducedMotion: "reduce",
  });
  page.on("pageerror", () => erros.push("Falha inesperada na página"));
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    const body = arquivos.get(url.pathname);
    if (url.origin !== origem || !body) {
      erros.push(url.pathname);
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
  await page.goto(`${origem}/index.html`);
  await expect(page.locator("#start-title")).toBeFocused();
  await page.context().setOffline(true);
  return disco;
}
test.afterEach(() => expect(erros).toEqual([]));
const preparar = (p: Page, modo: string, valor = "") =>
  p.evaluate(
    ([acao, dado]) => {
      Reflect.get(window, "simuladorDaCopia").preparar(acao, dado);
    },
    [modo, valor],
  );
const digitar = (p: Page, certa = true) =>
  p.evaluate((ok) => {
    Reflect.get(window, "simuladorDaCopia").digitar(ok);
  }, certa);
const sigilo = (p: Page) =>
  p.evaluate((): boolean => Reflect.get(window, "simuladorDaCopia").sigilo());
async function foto(p: Page, nome: string) {
  await p.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(Array.from(document.images, (img) => img.decode()));
  });
  expect(
    await p.evaluate(() =>
      [...document.querySelectorAll("main, .menu, body, dialog[open], .dialogo-corpo")].every(
        (el) => el.scrollWidth <= el.clientWidth + 1,
      ),
    ),
  ).toBe(true);
  if (process.env.CAPTURAS)
    await p.screenshot({
      path: `../../test-results/fidelidade/primeira-abertura/${test.info().project.name}-${nome}.png`,
      animations: "disabled",
      scale: "css",
      mask: [p.locator("dialog code:visible")],
      maskColor: "#777980",
    });
}

for (const theme of ["claro", "grafite"] as const) {
  test(`Primeira abertura · teclado, prévias e retomada · ${theme}`, async ({ page }) => {
    const disk = await abrir(page, theme);
    await page.setViewportSize({ width: 900, height: 600 });
    await foto(page, `${theme}-inicio`);
    await page.keyboard.press("Tab");
    await expect(botao(page, "Começar do zero")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#start-title")).toHaveText("Escolha um modelo");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("radio", { name: "Em branco" })).toBeFocused();
    for (const [name, habit] of [
      ["Trabalho", "Planejar o dia"],
      ["Faculdade", "Revisar a matéria"],
      ["Vida pessoal", "Caminhar"],
      ["Autônomo", "Retomar contatos"],
    ] as const) {
      await page.keyboard.press("ArrowDown");
      await expect(page.getByRole("radio", { name })).toBeChecked();
      await expect(page.locator("dl")).toContainText(habit);
      await expect(botao(page, "Continuar")).toBeEnabled();
      await foto(
        page,
        theme +
          "-" +
          name
            .normalize("NFD")
            .replace(/[^a-zA-Z]/g, "")
            .toLowerCase(),
      );
    }
    await page.reload();
    await expect(page.getByRole("radio", { name: "Autônomo" })).toBeChecked();
    await botao(page, "Continuar").click();
    await botao(page, "Voltar").click();
    await expect(page.getByRole("radio", { name: "Autônomo" })).toBeChecked();
    await botao(page, "Continuar").press("Enter");
    await expect(botao(page, "Decidir depois")).toBeEnabled();
    await page.reload();
    await expect(page.locator("#start-title")).toHaveText("Cópia de segurança");
    const before = disk.conteudo();
    disk.falharNaProximaGravacao("no_meio");
    await botao(page, "Decidir depois").click();
    await expect(page.getByRole("alert")).toContainText("Não foi possível salvar");
    expect(disk.conteudo()).toEqual(before);
    await foto(page, `${theme}-falha`);
    await botao(page, "Decidir depois").press("Enter");
    await expect(page.locator(".tarefas-abrir")).toHaveCount(2);
    await page.reload();
    await link(page, "Painel").press("Enter");
    await expect(page.locator(".overview-grid > [data-block]").first()).toHaveAttribute(
      "data-block",
      "projetos",
    );
    await expect(page.locator(".overview-grid > [data-block]")).toHaveCount(8);
    await foto(page, `${theme}-painel`);
    await botao(page, "Configurar cópia de segurança").click();
    await expect(botao(page, "Cópia de segurança")).toBeEnabled();
  });
  test(`Primeira abertura · em branco, pasta e cancelamento · ${theme}`, async ({ page }) => {
    await abrir(page, theme);
    await page.setViewportSize({ width: 390, height: 780 });
    await foto(page, `${theme}-estreita`);
    await botao(page, "Começar do zero").click();
    await page.getByRole("radio", { name: "Faculdade" }).check();
    await foto(page, `${theme}-modelo-estreito`);
    await page.getByRole("radio", { name: "Em branco" }).check();
    await botao(page, "Continuar").click();
    await preparar(page, "cancelar", "escolherPasta");
    await botao(page, "Escolher pasta").click();
    await expect(botao(page, "Decidir depois")).toBeEnabled();
    await preparar(page, "falhar", "sem_permissao");
    await botao(page, "Escolher pasta").click();
    await expect(page.getByRole("alert")).toContainText("gravar arquivos");
    await botao(page, "Escolher pasta").click();
    await expect(page.locator(".start-folder")).toContainText("Arquivo do cais");
    await foto(page, `${theme}-pasta`);
    await botao(page, "Concluir").click();
    await expect(page.locator(".tarefas-vazia")).toBeVisible();
    await link(page, "Painel").press("Enter");
    await expect(page.locator(".overview-top")).toBeVisible();
    await expect(botao(page, "Configurar cópia de segurança")).toHaveCount(0);
    await page.reload();
    await expect(page.locator(".tarefas-vazia")).toBeVisible();
  });
  test(`Primeira abertura · voltar, cancelar e recuperar · ${theme}`, async ({ page }) => {
    const disk = await abrir(page, theme);
    await botao(page, "Começar do zero").click();
    await botao(page, "Voltar").click();
    await botao(page, "Recuperar uma cópia").click();
    await expect(page.locator("#entrada-recuperacao")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(botao(page, "Recuperar uma cópia")).toBeFocused();
    await preparar(page, "novo");
    await botao(page, "Recuperar uma cópia").press("Enter");
    await expect(page.locator("#entrada-recuperacao")).toBeFocused();
    await digitar(page);
    await botao(page, "Escolher arquivo…").click();
    await expect(botao(page, "Sim, restaurar")).toBeEnabled();
    expect(await sigilo(page)).toBe(true);
    await foto(page, `${theme}-conferir`);
    await botao(page, "Sim, restaurar").click();
    await expect(page.locator(".copia-fim")).toContainText("reabra");
    expect(disk.conteudo().some(([id]) => id.startsWith("copia.tarefa~"))).toBe(false);
  });
}
test("Pular não volta a pedir um modelo", async ({ page }) => {
  await abrir(page);
  await botao(page, "Pular configuração").click();
  await expect(page.locator(".tarefas-vazia")).toBeVisible();
  await page.reload();
  await expect(page.locator(".tarefas-vazia")).toBeVisible();
});

