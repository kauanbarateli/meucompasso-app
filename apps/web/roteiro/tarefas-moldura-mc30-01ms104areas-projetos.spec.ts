// capturas: mc30-01ms104areas --project=memoria --project=safari --data-de-hoje
/** A própria janela, com Projetos em memória e disco e pasta de teste. */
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
        name: "projetos-em-memoria",
        enforce: "pre",
        transform(code, id) {
          if (!id.endsWith("/local/pagina/principal.tsx")) return;
          return (
            'import { projetosEmMemoria } from "../tela/projetos-memoria.tsx";\n' +
            code.replace("dados={dados}", "dados={projetosEmMemoria(dados)}")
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
  await page.setViewportSize({ width: 1220, height: 800 });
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
  await page.goto(`${origem}/index.html${disponivel ? "" : "?sem-projetos"}`);
  await page.getByRole("button", { name: "Pular configuração" }).click();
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
      "Biblioteca",
      "Finanças",
      "Ajustes",
    ]);
    await link(page, "Projetos").click();
    await expect(botao(page, "Abrir projeto Atlas da costa")).toBeVisible();
  }
}

test.afterEach(() => expect(erros).toEqual([]));

async function foto(page: Page, nome: string) {
  expect(await page.locator("body").innerText()).not.toMatch(
    /30 dias|sincroniz|ClickUp|em breve|delegar|entrar na conta|outro aparelho|foto própria/i,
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

const projeto = "Atlas da costa";
const tarefa = "Desenhar a enseada";
const pagina = (page: Page) => page.locator("#projetos");
const dialogo = (page: Page) => page.getByRole("dialog");
async function entrar(page: Page, titulo = projeto) {
  await botao(page, `Abrir projeto ${titulo}`).click();
  await expect(pagina(page).locator("h1")).toHaveText(titulo);
  await expect(pagina(page).locator("h1")).toBeFocused();
}
async function excluir(page: Page) {
  await botao(pagina(page), "Excluir").click();
  await expect(dialogo(page)).not.toContainText("30 dias");
  await botao(dialogo(page), "Excluir").click();
  await botao(pagina(page), "Excluídas").click();
}
async function novaTarefa(page: Page, nome: string, dias?: number) {
  await botao(pagina(page), "Nova tarefa").click();
  await dialogo(page).getByLabel("Tarefa", { exact: true }).fill(nome);
  if (dias) {
    const data = new Date(Date.now() + dias * 86400000).toISOString().slice(0, 10);
    await dialogo(page).getByLabel("Prazo (opcional)").fill(data);
  }
  await botao(dialogo(page), "Salvar").click();
  await expect(botao(pagina(page), nome)).toBeVisible();
}
async function ligarNota(page: Page) {
  await botao(pagina(page), "Vincular").click();
  await dialogo(page).getByLabel("Nota", { exact: true }).selectOption({ index: 1 });
  await botao(dialogo(page), "Vincular").click();
  await expect(pagina(page).locator("a.projetos-linha-titulo")).toHaveText("Roteiro");
}
test("Área sem resposta fica fora do menu e da tarefa", async ({ page }) => {
  await abrir(page, "claro", false);
  await expect(page.locator("aside a")).toHaveText([
    "Painel",
    "Tarefas",
    "Notas",
    "Agenda",
    "Hábitos",
    "Estudos",
    "Biblioteca",
    "Finanças",
    "Ajustes",
  ]);
  await botao(page, "Nova tarefa").click();
  await dialogo(page).getByRole("textbox").fill(tarefa);
  await botao(page, "Salvar tarefa").click();
  await botao(page, "Voltar às tarefas").click();
  await botao(page, tarefa).click();
  await expect(dialogo(page).getByRole("textbox", { name: /Título/ })).toBeVisible();
  await expect(page.locator(".projetos-campo")).toHaveCount(0);
  await expect(botao(page, "Ver projeto")).toHaveCount(0);
});
for (const tema of ["claro", "grafite"] as const) {
  test(`${tema} · oito capas, recusa sem perder os campos, edição e arquivo`, async ({ page }) => {
    await abrir(page, tema);
    await botao(page, "Novo projeto").click();
    const janela = dialogo(page);
    const nome = janela.getByLabel("Nome do projeto");
    const descricao = janela.getByLabel("Descrição (opcional)");
    await nome.fill("Vida marinha");
    await descricao.fill("Caderno de observação.");
    await expect(janela.locator(".projetos-gravuras-lista button")).toHaveCount(8);
    await botao(janela, "Baleia").click();
    await page.evaluate(() => window.dispatchEvent(new Event("recusar-gravacao")));
    await botao(janela, "Salvar").click();
    await expect(janela.getByRole("alert")).toContainText("Não foi salvo");
    await expect(nome).toHaveValue("Vida marinha");
    await expect(descricao).toHaveValue("Caderno de observação.");
    await expect(botao(janela, "Baleia")).toHaveAttribute("aria-pressed", "true");
    await foto(page, `${tema}-gravuras`);
    await botao(janela, "Salvar").click();
    await expect(pagina(page).locator("h1")).toHaveText("Vida marinha");
    await expect(pagina(page).locator("[data-cena=baleia]")).toBeVisible();
    await botao(page, "Editar projeto").click();
    await nome.fill("Vida no mar");
    await botao(janela, "Salvar").click();
    await expect(pagina(page).locator("h1")).toHaveText("Vida no mar");
    await botao(page, "Arquivar").click();
    await botao(page, "Desarquivar").click();
    await expect(botao(page, "Arquivar")).toBeVisible();
  });
  test(`${tema} · restaurar, cancelar e esvaziar`, async ({ page }) => {
    await abrir(page, tema);
    await entrar(page);
    await novaTarefa(page, tarefa);
    await botao(pagina(page), `Tirar ${tarefa} do projeto`).click();
    await expect(botao(pagina(page), tarefa)).toHaveCount(0);
    await botao(pagina(page), "Adicionar tarefa").click();
    await dialogo(page).getByLabel("Tarefa sem projeto").selectOption({ label: tarefa });
    await botao(dialogo(page), "Adicionar").click();
    await expect(botao(pagina(page), tarefa)).toBeVisible();
    await ligarNota(page);
    await excluir(page);
    const restaurar = botao(page, `Restaurar ${projeto}`);
    await expect(restaurar).toBeVisible();
    await foto(page, `${tema}-excluidas`);
    await restaurar.click();
    await expect(page.getByText("Nenhum projeto excluído.")).toBeVisible();
    await botao(page, "Todos os projetos").click();
    await entrar(page);
    await excluir(page);
    await expect(restaurar).toBeVisible();
    await botao(page, "Esvaziar").click();
    await expect(botao(dialogo(page), "Cancelar")).toBeFocused();
    await expect(dialogo(page)).toContainText("Isso não tem volta.");
    await foto(page, `${tema}-confirmacao`);
    await page.keyboard.press("Escape");
    await expect(restaurar).toBeVisible();
    await botao(page, "Esvaziar").click();
    await botao(dialogo(page), "Esvaziar").click();
    await expect(page.getByText("Nenhum projeto excluído.")).toBeVisible();
    await botao(page, "Todos os projetos").click();
    await expect(botao(page, "Abrir projeto Oficina de gravura")).toBeVisible();
    await expect(botao(page, `Abrir projeto ${projeto}`)).toHaveCount(0);
    await link(page, "Tarefas").click();
    await expect(botao(page, tarefa)).toBeVisible();
    await expect(page.locator(".tarefas-extra")).not.toContainText(projeto);
    await link(page, "Notas").click();
    await page.locator(".notas-cartao").filter({ hasText: "Roteiro" }).first().click();
    await expect(page.locator(".nota-aberta")).toContainText("Levar o mapa e as aquarelas.");
  });
  test(`${tema} · tarefa, vínculo, lista e quadro`, async ({ page }) => {
    await abrir(page, tema);
    await entrar(page);
    await novaTarefa(page, tarefa);
    const acao = botao(pagina(page), tarefa);
    await acao.press("Enter");
    const campo = dialogo(page).getByLabel("Projeto", { exact: true });
    await expect(campo.locator("option:checked")).toHaveText(projeto);
    await foto(page, `${tema}-tarefa`);
    await campo.selectOption("");
    await expect(campo).toHaveValue("");
    await expect(botao(dialogo(page), "Ver projeto")).toHaveCount(0);
    await campo.selectOption({ label: projeto });
    await expect(botao(dialogo(page), "Ver projeto")).toBeVisible();
    await expect(campo.locator("option:checked")).toHaveText(projeto);
    await page.keyboard.press("Escape");
    await expect(acao).toBeFocused();
    await link(page, "Tarefas").click();
    await expect(page.locator(".tarefas-extra")).toContainText(projeto);
    await foto(page, `${tema}-linha`);
    await botao(page, "Quadro").click();
    await expect(page.locator("[data-cartao-quadro]")).toContainText(projeto);
    await foto(page, `${tema}-quadro`);
    await botao(page, tarefa).click();
    await botao(dialogo(page), "Ver projeto").click();
    await expect(pagina(page).locator("h1")).toHaveText(projeto);
    await botao(page, "Voltar à tarefa").click();
    await expect(campo.locator("option:checked")).toHaveText(projeto);
  });
  test(`${tema} · pastas e teclado com movimento reduzido`, async ({ page }) => {
    await abrir(page, tema);
    await entrar(page);
    await novaTarefa(page, tarefa, 3);
    await novaTarefa(page, "Escolher o papel", 1);
    await botao(page, "Todos os projetos").click();
    const pasta = page.getByRole("button", { name: /^Pasta Atlas da costa/ });
    await expect(pasta).toBeFocused();
    await botao(page, "Novo projeto").focus();
    await page.mouse.move(0, 0);
    await expect(pagina(page).locator(".projetos-linhas .projetos-linha")).toHaveCount(2);
    await foto(page, `${tema}-lista`);
    await pasta.press("Enter");
    await expect(pasta).toHaveAttribute("aria-expanded", "true");
    const folha = page.locator(".projetos-pasta-folha").filter({ hasText: tarefa });
    await expect(folha).toBeVisible();
    await foto(page, `${tema}-pasta`);
    await page.keyboard.press("Escape");
    await expect(pasta).toBeFocused();
    await expect(pasta).toHaveAttribute("aria-expanded", "false");
    await pasta.press("Enter");
    await folha.press("Enter");
    await expect(dialogo(page).getByLabel("Projeto", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(pasta).toBeFocused();
  });
  test(`${tema} · vínculo e volta da nota`, async ({ page }) => {
    await abrir(page, tema);
    await entrar(page);
    await novaTarefa(page, tarefa);
    await ligarNota(page);
    await foto(page, `${tema}-pagina`);
    const nota = pagina(page).locator("a.projetos-linha-titulo");
    await nota.press("Enter");
    await expect(page.locator(".nota-aberta")).toContainText("Levar o mapa e as aquarelas.");
    await expect(page.locator(".projetos-do-registro")).toContainText(projeto);
    await foto(page, `${tema}-nota`);
    await botao(page, "Voltar ao projeto").click();
    await expect(nota).toBeFocused();
    await page.setViewportSize({ width: 900, height: 600 });
    await foto(page, `${tema}-compacta`);
    await link(page, "Notas").click();
    await link(page, projeto).click();
    await botao(page, "Voltar à nota").click();
    await expect(page.locator(".nota-aberta")).toContainText("Levar o mapa e as aquarelas.");
  });
}

