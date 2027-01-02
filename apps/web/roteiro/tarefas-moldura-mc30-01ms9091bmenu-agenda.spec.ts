// capturas: mc30-01ms9091bmenu --project=memoria --project=safari --data-de-hoje
/** A própria janela, com Agenda em memória e disco e pasta de teste. */
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { build } from "vite";
import { pastaEmMemoria } from "../../../modules/notas/tests/pasta-em-memoria.ts";
import { ponteEmMemoria } from "../../../modules/notas/tests/ponte-em-memoria.ts";
import { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";

test.use({ locale: "pt-BR", timezoneId: "America/Fortaleza" });
const origem = "https://moldura.invalid";
const arquivos = new Map<string, string | Buffer>();
test.beforeAll(async () => {
  const pacote = await build({
    configFile: fileURLToPath(new URL("../../mac/vite.local.ts", import.meta.url)),
    plugins: [
      {
        name: "agenda-em-memoria",
        enforce: "pre",
        transform(code, id) {
          if (!id.endsWith("/local/pagina/principal.tsx")) return;
          return (
            'import { agendaEmMemoria } from "../tela/agenda-memoria.tsx";\n' +
            code.replace("dados={dados}", "dados={agendaEmMemoria(dados)}")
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

async function abrir(page: Page, tema: "claro" | "grafite" = "claro", disponivel = true) {
  erros.length = 0;
  const disco = armazemDoMac();
  const pasta = pastaEmMemoria();
  pasta.situar("disponivel");
  pasta.porFora.escrever("Roteiro.md", "Levar o mapa e as aquarelas.");
  const ponte = ponteEmMemoria(pasta, new EventTarget());
  await page.clock.setFixedTime(new Date("2027-01-13T12:00:00Z"));
  await page.setViewportSize({ width: 1392, height: 900 });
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
  await page.goto(`${origem}/index.html${disponivel ? "" : "?sem-agenda"}`);
  await expect(page.locator(".tarefas-vazia")).toBeVisible();
  await expect(page.locator(".menu-assinatura")).toBeVisible();
  await page.context().setOffline(true);
  if (disponivel) {
    await expect(page.locator("aside a")).toHaveText([
      "Painel",
      "Tarefas",
      "Notas",
      "Projetos",
      "Agenda",
      "Hábitos",
      "Estudos",
      "Ajustes",
    ]);
    await link(page, "Agenda").click();
    await expect(page.getByRole("region", { name: "Grade semanal" })).toBeVisible();
  }
}

test.afterEach(() => expect(erros).toEqual([]));

async function foto(page: Page, nome: string) {
  expect(
    (await page.locator("#agenda:visible, dialog[open].agenda-janela").allInnerTexts()).join(" "),
  ).not.toMatch(
    /30 dias|sincroniz|Google|convidado|convites|em breve|conta(s)?\b|outro aparelho|internet|filtro/i,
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

const tarefa = "Imprimir as gravuras";
const dialogo = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true });
const campo = (p: Locator, name: string) => p.getByLabel(name, { exact: true });
const compromisso = (page: Page, nome: string) =>
  page.locator(".agenda-grade").getByRole("button", { name: new RegExp(`^${nome},`) });
const saida = (page: Page) =>
  page.evaluate(async () => {
    const fechar = Reflect.get(window, "salvarAntesDeFechar");
    if (typeof fechar !== "function")
      throw new Error("A janela não registrou a proteção de saída.");
    return await fechar();
  });

async function abrirTarefa(page: Page) {
  await botao(page, "Nova tarefa").click();
  await page.getByRole("dialog").getByRole("textbox").fill(tarefa);
  await botao(page, "Salvar tarefa").click();
  await botao(page, "Voltar às tarefas").click();
  await botao(page, tarefa).click();
  await expect(page.getByRole("dialog").getByRole("textbox", { name: /Título/ })).toBeVisible();
}

test("Sem resposta da Agenda, a tarefa e o menu não oferecem atalhos", async ({ page }) => {
  await abrir(page, "claro", false);
  await expect(page.locator("aside a")).toHaveText([
    "Painel",
    "Tarefas",
    "Notas",
    "Projetos",
    "Hábitos",
    "Estudos",
    "Ajustes",
  ]);
  await abrirTarefa(page);
  await expect(botao(page, "Reservar tempo")).toHaveCount(0);
});

for (const tema of ["claro", "grafite"] as const) {
  test(`${tema} · semana, mês, navegação e volta a hoje`, async ({ page }) => {
    await abrir(page, tema);
    await expect(page.locator("#agenda h1")).toBeFocused();
    await expect(compromisso(page, "Aquarela")).toBeVisible();
    await foto(page, `${tema}-semana`);
    await botao(page, "Mês").click();
    const mes = page.getByRole("region", { name: "Calendário mensal" });
    await expect(mes).toContainText("Impressão");
    await foto(page, `${tema}-mes`);
    await botao(page, "Próximo mês").click();
    await expect(page.locator(".agenda-barra h2")).toHaveText(/fevereiro/i);
    await botao(page, "Hoje").click();
    await expect(mes).toContainText("Aquarela");
    await botao(page, "Semana").click();
    await page.setViewportSize({ width: 900, height: 600 });
    await expect(compromisso(page, "Feira")).toBeVisible();
    await foto(page, `${tema}-compacta`);
  });
}

