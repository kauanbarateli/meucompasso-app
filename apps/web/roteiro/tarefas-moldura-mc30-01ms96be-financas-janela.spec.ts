// capturas: mc30-01ms96be --project=memoria --project=safari --data-de-hoje
/** A própria janela, com Finanças em memória, sem rede e sem extrato pessoal. */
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
        name: "financas-em-memoria",
        enforce: "pre",
        transform(code, id) {
          if (!id.endsWith("/local/pagina/principal.tsx")) return;
          return (
            'import { financeInMemory, chooseStatement } from "../tela/financas-memoria.tsx";\n' +
            'import { StatementOnMac } from "@app/financas/interface";\n' +
            code.replace(
              "<TelaLocal dados={dados} copia={copiaDoMac()} />",
              "<StatementOnMac value={chooseStatement}><TelaLocal dados={financeInMemory(dados)} copia={copiaDoMac()} /></StatementOnMac>",
            )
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
  const disco = armazemDoMac();
  const pasta = pastaEmMemoria();
  pasta.situar("disponivel");
  pasta.porFora.escrever("Roteiro.md", "Levar o mapa e as aquarelas.");
  const ponte = ponteEmMemoria(pasta, new EventTarget());
  await page.setViewportSize({ width: 1360, height: 860 });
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
      type: string;
      caminho?: string;
      action: string;
      revisao: string;
      mudancas: Parameters<typeof disco.porta.gravar>[1];
    }) => {
      const contract = "ponte-mac/v1";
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
  await expect(page.locator(".tarefas-vazia")).toBeVisible();
  await expect(page.locator(".menu-assinatura")).toBeVisible();
  await page.context().setOffline(true);
  await expect(page.locator("aside a")).toHaveText([
    "Painel",
    "Tarefas",
    "Notas",
    "Projetos",
    "Agenda",
    "Hábitos",
    "Estudos",
    "Finanças",
    "Ajustes",
  ]);
  await botao(page, "Abrir menu").press("Space");
  await link(page, "Estudos").press("ArrowDown");
  await expect(link(page, "Finanças")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#financas h1")).toBeFocused();
  if (mode !== "failure") await expect(page.locator(".financas-resumo")).toBeVisible();
}

test.afterEach(() => expect(erros).toEqual([]));

async function foto(page: Page, nome: string) {
  expect(await page.locator("body").innerText()).not.toMatch(
    /30 dias|sincroniz|ClickUp|em breve|delegar|entrar na conta|outro aparelho|internet|conexão|servidor|foto própria/i,
  );
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(Array.from(document.images, (img) => img.decode()));
  });
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll("main, .menu, body, dialog[open]")].every(
        (el) => el.scrollWidth <= el.clientWidth + 1,
      ),
    ),
  ).toBe(true);
  if (process.env.CAPTURAS)
    await page.screenshot({
      path: `../../test-results/fidelidade/moldura/${test.info().project.name}-financas-${nome}.png`,
      animations: "disabled",
      scale: "css",
    });
}

const modal = (page: Page) => page.locator("#financas dialog[open]");
const press = (p: Page | Locator, name: string) => botao(p, name).press("Enter");
const balance = (page: Page) => page.locator(".financas-grande");
const spent = (page: Page) => page.locator(".financas-gasto");
const bill = (page: Page, name: string) =>
  page.locator(".financas-do-mes button").filter({ hasText: name });
const recent = (page: Page) => page.locator(".financas-lancamentos");
async function start(page: Page, name: string) {
  await page.locator(".financas-criar summary").press("Enter");
  await press(page.locator(".financas-criar"), name);
  await expect(modal(page)).toBeVisible();
}
async function close(page: Page) {
  await page.keyboard.press("Escape");
  await expect(modal(page)).toHaveCount(0);
}
async function privateView(page: Page) {
  await expect(page.locator("#financas")).toContainText("Valores ocultos");
  await expect(page.locator("#financas")).not.toContainText(
    /R\$|\d+,\d\d|Feira do bairro|Luz do ateliê|Mesa de desenho|Viagem ao litoral/,
  );
  await expect(
    page.locator(
      "#financas input, #financas svg[aria-label*='R$'], #financas [title*='R$'], #financas .financas-historico",
    ),
  ).toHaveCount(0);
  expect(await page.locator("#financas").ariaSnapshot()).not.toMatch(/R\$|\d+,\d\d/);
}

for (const theme of ["claro", "grafite"] as const) {
  test(`Finanças · visão geral, orçamento e contas · ${theme}`, async ({ page }) => {
    await abrir(page, theme);
    await expect(balance(page)).toContainText("4.445,00");
    await expect(spent(page)).toContainText("1.615,00");
    await expect(page.getByText("Viagem ao litoral", { exact: true }).first()).toBeVisible();
    await expect(bill(page, "Luz do ateliê")).toBeInViewport();
    await foto(page, `${theme}-inicio`);
    await page.setViewportSize({ width: 900, height: 600 });
    await expect(bill(page, "Luz do ateliê")).toBeInViewport();
    await expect(spent(page)).toBeInViewport();
    await foto(page, `${theme}-estreita`);
    await page.setViewportSize({ width: 1240, height: 820 });
    await press(page, "Orçamento");
    await expect(page.locator("#financas h1")).toHaveText("Orçamento");
    await foto(page, `${theme}-orcamento`);
    await press(page, "Editar limites");
    await expect(modal(page).getByLabel(/Limite de Moradia/i)).toBeVisible();
    await foto(page, `${theme}-limites`);
    await close(page);
    await press(page, "Contas");
    await expect(page.locator("#financas")).toContainText("Encomenda de gravuras");
    await foto(page, `${theme}-contas`);
    await press(page, "Mês seguinte");
    await expect(page.locator(".financas-cabecalho")).toContainText("Fevereiro");
    await press(page, "Mês anterior");
    await expect(bill(page, "Plano de celular")).toBeVisible();
  });

  }

