/** A entrada de produção com as duas partes do MS-84. Só o disco e o transporte são de teste. */
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { build } from "vite";
import { armazemDoMac } from "../../../../packages/sync/tests/armazem-do-mac.ts";

const origem = "https://moldura.invalid";
const arquivos = new Map<string, string | Buffer>();
test.beforeAll(async () => {
  const pacote = await build({
    configFile: fileURLToPath(new URL("../../vite.local.ts", import.meta.url)),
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
const radio = (p: Page, name: string) => p.getByRole("radio", { name, exact: true });
const nome = (p: Page) => p.getByRole("textbox", { name: "Nome", exact: true });
const erros: string[] = [];

async function abrir(page: Page, tema: "claro" | "grafite" = "claro") {
  erros.length = 0;
  const disco = armazemDoMac();
  await page.setViewportSize({ width: 1100, height: 720 });
  await page.emulateMedia({
    colorScheme: tema === "grafite" ? "dark" : "light",
    reducedMotion: "reduce",
  });
  page.on("pageerror", (e) => erros.push(e.message));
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
      action: string;
      revisao: string;
      mudancas: Parameters<typeof disco.porta.gravar>[1];
    }) => {
      const contract = "ponte-mac/v1";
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
  await expect(page.locator(".tarefas-vazia")).toBeVisible();
  await expect(page.locator(".menu-assinatura")).toBeVisible();
  return disco;
}

test.afterEach(() => expect(erros).toEqual([]));

async function foto(page: Page, nome: string) {
  await expect(page.locator("body")).not.toContainText(
    /30 dias|sincroniz|ClickUp|em breve|em conflito|entrar|conta|envio|outro aparelho/i,
  );
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(Array.from(document.images, (img) => img.decode()));
  });
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll("main, .menu, body")].every(
        (el) => el.scrollWidth <= el.clientWidth + 1,
      ),
    ),
  ).toBe(true);
  if (process.env.CAPTURAS)
    await page.screenshot({
      path: `../../test-results/fidelidade/moldura/${test.info().project.name}-${nome}.png`,
      animations: "disabled",
      scale: "css",
    });
}

async function criar(page: Page, titulo: string) {
  await botao(page, "Nova tarefa").click();
  await page.getByRole("dialog").getByRole("textbox").fill(titulo);
  await botao(page, "Salvar tarefa").click();
  await botao(page, "Voltar às tarefas").click();
  await expect(botao(page, titulo)).toBeVisible();
}

async function excluir(page: Page, titulo: string) {
  await botao(page, titulo).click();
  await botao(page, "Excluir tarefa").click();
  await expect(page.getByRole("dialog")).toContainText("restaurar a tarefa em Excluídas");
  await botao(page, "Confirmar exclusão").click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(botao(page, titulo)).toHaveCount(0);
}

test("Somente teclado · abrir, navegar, escrever, escolher o menu, fechar e voltar", async ({
  page,
}) => {
  const disco = await abrir(page);
  const tecla = (key: string) => page.keyboard.press(key);
  await tecla("Tab");
  await expect(botao(page, "Abrir menu")).toBeFocused();
  await tecla("Space");
  await tecla("ArrowDown");
  await expect(link(page, "Tarefas")).toBeFocused();
  await tecla("ArrowDown");
  await expect(link(page, "Notas")).toBeFocused();
  await tecla("ArrowDown");
  await expect(link(page, "Ajustes")).toBeFocused();
  await tecla("Enter");
  await expect(page.locator("#ajustes h1")).toBeFocused();
  await tecla("Tab");
  await expect(nome(page)).toBeFocused();
  await page.keyboard.type("Lia");
  await tecla("Enter");
  await expect.poll(() => disco.gravacoes.length).toBe(1);
  await tecla("Tab");
  await tecla("Tab");
  await expect(page.locator("#tema-local")).toBeFocused();
  await tecla("g");
  await expect(page.locator("html")).toHaveAttribute("data-mc-theme", "grafite");
  await tecla("Tab");
  await expect(radio(page, "Cápsula")).toBeFocused();
  await tecla("ArrowRight");
  await expect(radio(page, "Veleiro")).toBeChecked();
  await tecla("Tab");
  await expect(page.locator("#capa-local")).toBeFocused();
  await tecla("f");
  await expect(page.locator("#capa-local")).toHaveValue("farol");
  await foto(page, "teclado");
  for (let i = 0; i < 5; i++) await tecla("Shift+Tab");
  await expect(botao(page, "Abrir menu")).toBeFocused();
  await tecla("ArrowUp");
  await expect(link(page, "Ajustes")).toBeFocused();
  await tecla("Escape");
  await expect(botao(page, "Abrir menu")).toBeFocused();
  await tecla("Enter");
  await tecla("Tab");
  await expect(link(page, "Tarefas")).toBeFocused();
  await tecla("Enter");
  await expect(page.locator("#tarefas h1")).toBeFocused();
  expect(disco.gravacoes).toHaveLength(4);
});

test("Ajustes · repete a gravação com o nome preservado e relê a capa e o tema", async ({
  page,
}) => {
  const disco = await abrir(page);
  await link(page, "Ajustes").click();
  await nome(page).fill("Lia Ramos");
  disco.falharNaProximaGravacao("no_meio");
  await botao(page, "Salvar").click();
  await expect(page.getByRole("alert")).toContainText("Não foi salvo");
  await expect(nome(page)).toHaveValue("Lia Ramos");
  expect(disco.gravacoes).toHaveLength(0);
  await foto(page, "falha");
  await botao(page, "Tentar de novo").click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.locator("#tema-local").selectOption("grafite");
  await expect(page.locator("html")).toHaveAttribute("data-mc-theme", "grafite");
  await page.locator("#capa-local").selectOption("baleia");
  await expect(page.locator("#capa-local")).toHaveValue("baleia");
  await radio(page, "Índice").click();
  await expect(page.locator(".menu-local")).toHaveAttribute("data-formato", "indice");
  await page.reload();
  await expect(page.locator(".menu-local")).toHaveAttribute("data-formato", "indice");
  await link(page, "Ajustes").click();
  await expect(nome(page)).toHaveValue("Lia Ramos");
  await expect(page.locator("#tema-local")).toHaveValue("grafite");
  await expect(page.locator("#capa-local")).toHaveValue("baleia");
  await expect(page.locator("#capa-local option")).toHaveCount(11);
  await page.locator("#capa-local").selectOption("sem_imagem");
  await expect(page.locator(".capa-local img")).toHaveCount(0);
  await page.locator("#tema-local").selectOption("sistema");
  await expect(page.locator("html")).not.toHaveAttribute("data-mc-theme", /.+/);
});

for (const tema of ["claro", "grafite"] as const) {
  test(`Menu · ${tema} · os quatro formatos e só as áreas prontas`, async ({ page }) => {
    await abrir(page, tema);
    await criar(page, "Revisar o roteiro da oficina");
    await criar(page, "Separar os livros para doação");
    await criar(page, "Escolher o papel do convite");
    await expect(page.locator("aside a")).toHaveText(["Tarefas", "Notas", "Ajustes"]);
    await foto(page, `${tema}-tarefas`);
    await botao(page, "Quadro").click();
    await link(page, "Ajustes").click();
    await nome(page).fill("Lia Ramos");
    await botao(page, "Salvar").click();
    await expect(botao(page, "Salvar")).toHaveAttribute("aria-disabled", "true");
    await page.locator("#capa-local").selectOption("farol");
    await expect(page.locator("#capa-local")).toHaveValue("farol");
    await foto(page, `${tema}-capsula`);
    for (const [rotulo, codigo] of [
      ["Índice", "indice"],
      ["Veleiro", "veleiro"],
      ["Borda", "borda"],
    ] as const) {
      await radio(page, rotulo).click();
      await expect(page.locator(".menu-local")).toHaveAttribute("data-formato", codigo);
      await foto(page, `${tema}-${codigo}`);
      if (codigo !== "indice") {
        await botao(page, "Abrir menu").click();
        await expect(link(page, "Tarefas")).toBeVisible();
        await foto(page, `${tema}-${codigo}-aberto`);
        await page.keyboard.press("Escape");
        await expect(link(page, "Tarefas")).toBeHidden();
      }
    }
    await botao(page, "Abrir menu").click();
    await link(page, "Tarefas").click();
    await expect(botao(page, "Quadro")).toHaveAttribute("aria-pressed", "true");
    await page.setViewportSize({ width: 390, height: 780 });
    await botao(page, "Abrir menu").click();
    await link(page, "Ajustes").click();
    await radio(page, "Cápsula").click();
    await expect(page.locator(".menu-local")).toHaveAttribute("data-formato", "capsula");
    await foto(page, `${tema}-estreita`);
  });

  test(`Excluídas · ${tema} · cancelar, falhar, repetir e conferir o disco`, async ({ page }) => {
    const disco = await abrir(page, tema);
    const manter = "Preparar a oficina de desenho";
    const primeira = "Separar os pincéis";
    const segunda = "Revisar o convite";
    for (const titulo of [manter, primeira, segunda]) await criar(page, titulo);
    await excluir(page, primeira);
    await excluir(page, segunda);
    await botao(page, "Quadro").click();
    await page.locator("#filtro-situacao").selectOption("deleted");
    await expect(page.locator(".tarefas-excluida")).toHaveCount(2);
    await foto(page, `${tema}-excluidas`);
    const antes = disco.conteudo();
    const esvaziar = botao(page, "Esvaziar");
    await esvaziar.press("Enter");
    const dialogo = page.getByRole("dialog", { name: "Esvaziar Excluídas?" });
    await expect(dialogo).toContainText("Isso não tem volta.");
    await expect(dialogo).toContainText("2 tarefas");
    await expect(botao(dialogo, "Cancelar")).toBeFocused();
    await foto(page, `${tema}-confirmar`);
    await page.keyboard.press("Escape");
    await expect(esvaziar).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(botao(dialogo, "Cancelar")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialogo).toHaveCount(0);
    expect(disco.conteudo()).toEqual(antes);
    disco.falharNaProximaGravacao("no_meio");
    await page.keyboard.press("Enter");
    await expect(botao(dialogo, "Cancelar")).toBeFocused();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(dialogo.getByRole("alert")).toBeVisible();
    expect(disco.conteudo()).toEqual(antes);
    await botao(dialogo, "Tentar esvaziar de novo").press("Space");
    await expect(dialogo).toHaveCount(0);
    await expect(page.locator(".tarefas-vazia")).toBeVisible();
    await expect(esvaziar).toHaveCount(0);
    await expect(botao(page, "Desfazer")).toHaveCount(0);
    await expect(page.locator("#tarefas h1")).toBeFocused();
    await foto(page, `${tema}-vazia`);
    expect(disco.conteudo().filter(([id]) => id.startsWith("copia.tarefa~"))).toHaveLength(1);
    await page.reload();
    await expect(page.locator(".tarefas-vazia")).toBeVisible();
    await page.locator("#filtro-situacao").selectOption("");
    await botao(page, "Lista").click();
    await expect(botao(page, manter)).toBeVisible();
    await expect(page.locator(".tarefas-linha")).toHaveCount(1);
  });
}

test("Excluídas · o aviso de uma tarefa exige confirmação mesmo sem falha", async ({ page }) => {
  const disco = await abrir(page);
  const titulo = "Escolher papel para a oficina";
  await criar(page, titulo);
  await excluir(page, titulo);
  await page.locator("#filtro-situacao").selectOption("deleted");
  const gravacoes = disco.gravacoes.length;
  await botao(page, "Esvaziar").click();
  const dialogo = page.getByRole("dialog");
  await expect(dialogo).toContainText("A tarefa será apagada de vez. Isso não tem volta.");
  await expect(botao(dialogo, "Cancelar")).toBeFocused();
  expect(disco.gravacoes).toHaveLength(gravacoes);
  await botao(dialogo, "Esvaziar").click();
  await expect(page.getByText("Nenhuma tarefa excluída.")).toBeVisible();
  await expect(page.locator("#tarefas h1")).toBeFocused();
  expect(disco.gravacoes).toHaveLength(gravacoes + 1);
  await page.reload();
  await expect(page.getByText("Nenhuma tarefa excluída.")).toBeVisible();
  await expect(botao(page, "Esvaziar")).toHaveCount(0);
});
