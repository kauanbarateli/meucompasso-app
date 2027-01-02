// capturas: mc30-01ms104areas --project=memoria --project=safari --data-de-hoje
/** A janela com o motor local ou a simulação da tela, sempre sobre disco e pasta de teste. */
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
        name: "biblioteca-em-memoria",
        enforce: "pre",
        transform(code, id) {
          if (!id.endsWith("/local/pagina/principal.tsx")) return;
          return (
            'import { bibliotecaEmMemoria, testPhotos } from "../tela/biblioteca-memoria.tsx";\n' +
            'const real = location.search === "?disco";\n' +
            code
              .replace("dados={dados}", "dados={real ? dados : bibliotecaEmMemoria(dados)}")
              .replace("porta={bookPhotos}", "porta={real ? bookPhotos : testPhotos}")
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
  const catalog: unknown[] = [];
  const photos = new Map<string, string>();
  let refuseCrop = false;
  await page.exposeFunction("recusarRecorte", () => {
    refuseCrop = true;
  });
  const preview = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 800;
    canvas.height = 1200;
    const context = canvas.getContext("2d");
    if (!context) throw new Error();
    context.fillStyle = "#ba543c";
    context.fillRect(0, 0, 800, 1200);
    context.fillStyle = "#ffdab1";
    context.beginPath();
    context.arc(400, 590, 310, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = "#122d43";
    context.fillRect(0, 765, 800, 435);
    context.fillStyle = "#ffdab1";
    context.font = "bold 80px Georgia";
    context.fillText("Entardecer", 175, 970);
    return canvas.toDataURL("image/jpeg");
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({
    colorScheme: tema === "grafite" ? "dark" : "light",
    reducedMotion: "reduce",
  });
  page.on("pageerror", (e) => erros.push(e.message));
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origem && url.pathname === "/api/v1/capas/731")
      return route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 240"><rect width="160" height="240" fill="#172839"/><circle cx="80" cy="145" r="56" fill="#e9c89a"/><path fill="#438299" d="M0 140Q75 110 160 140V240H0Z"/><text x="80" y="55" text-anchor="middle" font-size="23" fill="#f6ece4">Mar aberto</text></svg>',
      });
    if (
      url.origin === origem &&
      url.pathname.startsWith("/api/v1/fotos/") &&
      [...photos.values()].includes(url.pathname.split("/").at(-1) ?? "")
    )
      return route.fulfill({
        contentType: "image/jpeg",
        body: Buffer.from(preview.split(",")[1] ?? "", "base64"),
      });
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
      input?: { title?: string };
      owner_id?: string;
      previous_id?: string;
      photo_id?: string;
      purpose?: string;
      action: string;
      revisao: string;
      mudancas: Parameters<typeof disco.porta.gravar>[1];
    }) => {
      const contract = "ponte-mac/v1";
      if (mensagem.type === "capasLocais") {
        catalog.push(mensagem);
        if (mode === "indisponivel" || mensagem.input?.title === "Ilha de papel")
          throw new Error("Sem rede");
        return {
          contract,
          ok: true,
          data:
            mensagem.action === "guardar"
              ? true
              : [{ cover_id: 731, title: "Mar aberto", author: "Lia Rios", year: 2026 }],
        };
      }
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
      if (mensagem.type === "fotos" && mode === "disco") {
        const { owner_id: owner, action } = mensagem;
        const reply = (data: unknown) => ({ contract, ok: true, data });
        if (action === "livros") return reply(Object.fromEntries(photos));
        if (mensagem.purpose === "capa_livro" && owner) {
          const current = photos.get(owner) ?? null;
          if (action === "ler") return reply(current);
          if (action === "escolher")
            return reply({ id: crypto.randomUUID(), width: 800, height: 1200, thumbnail: preview });
          if (action === "descartar") return reply(null);
          if (action === "recortar") {
            if (refuseCrop) {
              refuseCrop = false;
              throw new Error("Recorte recusado");
            }
            return reply(crypto.randomUUID());
          }
          if (current !== mensagem.previous_id) throw Error("Foto anterior mudou");
          if (action === "remover") {
            photos.delete(owner);
            return reply(null);
          }
          if (action === "aplicar" && mensagem.photo_id) {
            photos.set(owner, mensagem.photo_id);
            return reply(mensagem.photo_id);
          }
        }
      }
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
    Object.assign(window, {
      __capaRealNoMac: location.search === "?disco",
      webkit: { messageHandlers: { ponte } },
    });
  });
  await page.goto(`${origem}/index.html?${mode}`);
  await page.getByRole("button", { name: "Pular configuração" }).click();
  await expect(page.locator(".tarefas-vazia")).toBeVisible();
  await expect(page.locator(".menu-assinatura")).toBeVisible();
  await page.context().setOffline(true);
  if (mode !== "sem-biblioteca") {
    await link(page, "Biblioteca").press("Enter");
    await expect(page.locator("#biblioteca h1")).toHaveText("Biblioteca");
  }
  return catalog;
}

test.afterEach(() => expect(erros).toEqual([]));

async function foto(page: Page, nome: string) {
  expect(await page.locator("body").innerText()).not.toMatch(
    /30 dias|sincroniz|ClickUp|em breve|delegar|entrar na conta|outro aparelho/i,
  );
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(Array.from(document.images, (img) => img.decode().catch(() => undefined)));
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

const dialog = (page: Page) => page.getByRole("dialog");
const add = (page: Page) => botao(page, "Adicionar livro").first();
const title = "A casa das marés";

for (const theme of ["claro", "grafite"] as const) {
  test(`Estante, sessão com pausa e histórico · ${theme}`, async ({ page }) => {
    await abrir(page, theme);
    await expect(botao(page, title)).toBeVisible();
    await expect(page.getByText("Continue lendo", { exact: true })).toBeVisible();
    await foto(page, `${theme}-estante`);
    await botao(page, title).press("Enter");
    await expect(page.locator("#biblioteca h1")).toHaveText("Detalhes do livro");
    await botao(page, "Iniciar leitura").press("Enter");
    await botao(page, "Começar").click();
    await botao(page, "Pausar").press("Space");
    await expect(botao(page, "Retomar")).toBeFocused();
    const clock = await dialog(page).getByRole("timer").innerText();
    await foto(page, `${theme}-pausa`);
    await page.keyboard.press("Escape");
    await expect(botao(page, "Voltar à leitura")).toBeFocused();
    await botao(page, "Voltar à leitura").click();
    await expect(dialog(page).getByRole("timer")).toHaveText(clock);
    await botao(page, "Retomar").click();
    await botao(page, "Terminar").click();
    await dialog(page).getByLabel("Em que página você parou?").fill("163");
    await dialog(page).getByLabel("Minutos lidos").fill("16");
    await botao(dialog(page), "Salvar leitura").click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByRole("list", { name: "Registros de leitura" })).toContainText("163");
    await foto(page, `${theme}-historico`);
    await botao(page, "Biblioteca").click();
    await expect(botao(page, title)).toBeVisible();
    await page.setViewportSize({ width: 390, height: 800 });
    await foto(page, `${theme}-estreita`);
  });

  test(`Escolher uma capa, só após pedido · ${theme}`, async ({ page }) => {
    const catalog = await abrir(page, theme, "vazia");
    await add(page).click();
    const form = dialog(page);
    await form.getByLabel("Título").fill("Mar aberto");
    await form.getByLabel("Autor", { exact: true }).fill("Lia Rios");
    await form.getByLabel("Total de páginas").fill("300");
    expect(catalog).toEqual([]);
    await botao(form, "Buscar na internet").click();
    const choice = form.getByRole("button", { name: /Escolher capa de Mar aberto/ });
    await expect(choice).toBeEnabled();
    await foto(page, `${theme}-procura`);
    await choice.click();
    await botao(form, "Adicionar ao painel").click();
    await expect(botao(page, "Mar aberto").locator("img[data-pronta=true]")).toBeVisible();
    expect(catalog).toEqual([
      {
        contract: "ponte-mac/v1",
        type: "capasLocais",
        action: "procurar",
        input: { title: "Mar aberto", author: "Lia Rios" },
      },
      { contract: "ponte-mac/v1", type: "capasLocais", action: "guardar", cover_id: 731 },
    ]);
  });

  test(`Sem rede, conserva o cadastro e a ilustração · ${theme}`, async ({ page }) => {
    const requests = await abrir(page, theme, "indisponivel");
    await add(page).click();
    const form = dialog(page);
    await form.getByLabel("Título").fill("Ilha de papel");
    await botao(form, "Buscar na internet").click();
    await expect(form).toContainText("A busca está indisponível.");
    await expect(form.getByLabel("Título")).toHaveValue("Ilha de papel");
    await foto(page, `${theme}-sem-rede`);
    await botao(form, "Adicionar ao painel").click();
    await expect(botao(page, "Ilha de papel").locator("svg")).toBeVisible();
    expect(requests).toHaveLength(1);
  });

  test(`Foto privada com recorte · ${theme}`, async ({ page }) => {
    const requests = await abrir(page, theme, "vazia");
    await add(page).click();
    const form = page.getByRole("dialog", { name: "Adicionar livro" });
    await form.getByLabel("Título").fill("Entardecer");
    await botao(form, "Escolher foto").click();
    const crop = page.getByRole("dialog", { name: "Recortar foto da capa" });
    await expect(crop).toBeVisible();
    await foto(page, `${theme}-recorte`);
    await botao(crop, "Aplicar recorte").click();
    await expect(form).toContainText("Foto própria");
    await botao(form, "Adicionar ao painel").click();
    await expect(botao(page, "Entardecer").locator("img[data-pronta=true]")).toBeVisible();
    expect(requests).toEqual([]);
    await foto(page, `${theme}-foto`);
  });

  test(`Série, filme, restaurar e esvaziar · ${theme}`, async ({ page }) => {
    await abrir(page, theme, "vazia");
    for (const [kind, name] of [
      ["series", "Caminhos"],
      ["film", "A trilha"],
    ] as const) {
      await botao(page, "Adicionar filme ou série").first().click();
      const form = dialog(page);
      await form.getByLabel("Tipo", { exact: true }).selectOption(kind);
      await form.getByLabel("Título").fill(name);
      if (kind === "film") await form.getByLabel("Duração em minutos").fill("120");
      else await form.getByLabel("1ª temporada (opcional)").fill("6");
      await botao(form, "Adicionar").click();
      await expect(botao(page, `Editar ${name}`)).toBeVisible();
    }
    await foto(page, `${theme}-videos`);
    for (const restore of [true, false]) {
      await botao(page, "Editar Caminhos").click();
      await botao(dialog(page), "Excluir obra").click();
      await dialog(page).locator('button[type="submit"]').click();
      await expect(botao(page, "Editar Caminhos")).toHaveCount(0);
      await botao(page, "Excluídas").click();
      const recover = botao(page, "Restaurar Caminhos");
      await expect(recover).toBeVisible();
      if (restore) {
        await recover.click();
        await expect(recover).toHaveCount(0);
      } else {
        await botao(page, "Esvaziar").click();
        await expect(botao(dialog(page), "Cancelar")).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(recover).toBeVisible();
        await botao(page, "Esvaziar").click();
        await foto(page, `${theme}-esvaziar`);
        await botao(dialog(page), "Esvaziar").click();
        await expect(page.locator("#biblioteca")).toContainText("Nenhuma obra excluída.");
      }
      await botao(page, "Biblioteca").click();
      await expect(botao(page, "Editar A trilha")).toBeVisible();
    }
    await expect(botao(page, "Editar Caminhos")).toHaveCount(0);
  });

  test(`Nota ligada à página do livro · ${theme}`, async ({ page }) => {
    await abrir(page, theme);
    await botao(page, title).click();
    await botao(page, `Notas de ${title}`).click();
    await dialog(page).getByLabel("Nota", { exact: true }).selectOption({ index: 1 });
    await dialog(page).getByLabel("Página (opcional)").fill("41");
    await botao(dialog(page), "Ligar nota").click();
    await expect(page.locator(".biblioteca-nota")).toContainText("Roteiro");
    await foto(page, `${theme}-nota`);
    await page.getByRole("link", { name: /Ver nota completa/ }).click();
    await expect(page.getByRole("textbox", { name: "Texto da nota" })).toBeVisible();
  });
}

test("Sem permissão para a estante", async ({ page }) => {
  await abrir(page, "claro", "negada");
  await expect(page.locator("#biblioteca")).toContainText("Sem permissão");
  await foto(page, "negada");
});
test("Sem a área, o menu preserva só as opções disponíveis", async ({ page }) => {
  await abrir(page, "claro", "sem-biblioteca");
  await expect(link(page, "Biblioteca")).toHaveCount(0);
});

for (const theme of ["claro", "grafite"] as const) {
  test(`Motor local · foto, catálogo e pausa sobrevivem a reabrir · ${theme}`, async ({ page }) => {
    test.setTimeout(60000);
    const catalog = await abrir(page, theme, "disco");
    const form = dialog(page);
    const photo = botao(page, "Entardecer").locator("img[data-pronta=true]");
    const image = botao(page, "Mar aberto").locator("img[data-pronta=true]");
    for (const book of ["Ilha de papel", "Mar aberto", "Entardecer"]) {
      await add(page).click();
      await form.getByLabel("Título").fill(book);
      await form.getByLabel("Total de páginas").fill("320");
      if (book === "Entardecer") {
        await botao(form, "Escolher foto").click();
        const crop = page.getByRole("dialog", { name: "Recortar foto da capa" });
        await botao(crop, "Aplicar recorte").click();
        await expect(crop).toBeHidden();
        await expect(form).toContainText("Foto própria");
      } else {
        await botao(form, "Buscar na internet").click();
        if (book === "Ilha de papel") {
          await expect(form).toContainText("A busca está indisponível.");
          await foto(page, `${theme}-disco-sem-rede`);
        } else {
          await form.getByRole("button", { name: /Escolher capa de Mar aberto/ }).click();
          await expect(form).toContainText("Capa da internet");
        }
      }
      await botao(form, "Adicionar ao painel").click();
      await expect(form).toBeHidden();
      await expect(botao(page, book)).toBeVisible();
    }
    await expect(image).toBeVisible();
    await expect(photo).toBeVisible();
    const src = await photo.getAttribute("src");
    await foto(page, `${theme}-disco-estante`);
    await botao(page, "Entardecer").click();
    await botao(page, "Iniciar leitura").click();
    await botao(form, "Começar").click();
    await botao(form, "Pausar").click();
    await expect(botao(form, "Retomar")).toBeVisible();
    const clock = await form.getByRole("timer").innerText();
    await page.reload();
    await link(page, "Biblioteca").click();
    await expect(image).toHaveAttribute("src", "/api/v1/capas/731");
    await expect(photo).toHaveAttribute("src", src ?? "");
    await botao(page, "Entardecer").click();
    await botao(page, "Voltar à leitura").click();
    await expect(form.getByRole("timer")).toHaveText(clock);
    await foto(page, `${theme}-disco-pausa`);
    await botao(form, "Retomar").click();
    await botao(form, "Terminar").click();
    await form.getByLabel("Em que página você parou?").fill("163");
    await form.getByLabel("Minutos lidos").fill("18");
    await botao(form, "Salvar leitura").click();
    await expect(page.getByRole("list", { name: "Registros de leitura" })).toContainText("163");
    await foto(page, `${theme}-disco-historico`);
    await link(page, "Painel").click();
    const block = page.locator('[data-block="biblioteca"]');
    await expect(block).toContainText("Entardecer");
    await expect(block).toContainText("163");
    await expect(block.locator("img[data-pronta=true]")).toHaveAttribute("src", src ?? "");
    await block.scrollIntoViewIfNeeded();
    await foto(page, `${theme}-disco-painel`);
    expect(catalog).toHaveLength(3);
  });

  test(`Motor local · obra, projeto, nota e busca · ${theme}`, async ({ page }) => {
    test.setTimeout(60000);
    const catalog = await abrir(page, theme, "disco");
    const form = dialog(page);
    await link(page, "Notas").click();
    await expect(page.locator("#notas")).toContainText("Roteiro");
    await link(page, "Projetos").click();
    await botao(page, "Novo projeto").click();
    await form.getByLabel("Nome do projeto").fill("Caderno de viagem");
    await botao(form, "Farol").click();
    await botao(form, "Salvar").click();
    await expect(page.locator("#projetos h1")).toHaveText("Caderno de viagem");
    await link(page, "Biblioteca").click();
    await add(page).click();
    await form.getByLabel("Título").fill(title);
    await form.getByLabel("Autor", { exact: true }).fill("Lia Rios");
    await botao(form, "Adicionar ao painel").click();
    await botao(page, title).click();
    const project = page.locator("#biblioteca .projetos-do-registro");
    await project.getByLabel("Vincular a um projeto").selectOption({ label: "Caderno de viagem" });
    await botao(project, "Vincular").click();
    await project.getByRole("link", { name: "Caderno de viagem" }).click();
    await expect(page.locator("#projetos h1")).toHaveText("Caderno de viagem");
    const work = page.locator(".projetos-itens").getByRole("link", { name: title });
    await expect(work).toBeVisible();
    await foto(page, `${theme}-disco-projeto`);
    await work.click();
    await expect(page.locator("#biblioteca h1")).toHaveText("Detalhes do livro");
    await botao(page, `Notas de ${title}`).click();
    await form.getByLabel("Nota", { exact: true }).selectOption({ index: 1 });
    await form.getByLabel("Página (opcional)").fill("41");
    await botao(form, "Ligar nota").click();
    await expect(page.locator(".biblioteca-nota")).toContainText("Roteiro");
    await foto(page, `${theme}-disco-nota`);
    await page.getByRole("link", { name: /Ver nota completa/ }).click();
    const back = page.locator("#notas a[data-work]");
    await expect(back).toHaveText(title);
    await back.click();
    await expect(page.locator("#biblioteca h1")).toHaveText("Detalhes do livro");
    await page.reload();
    await expect(link(page, "Biblioteca")).toBeVisible();
    await page.keyboard.press("Control+k");
    const query = page.getByRole("combobox", { name: "Buscar no aplicativo" });
    await query.fill("mares");
    await expect(page.locator(".busca-linha").first()).toContainText(title);
    await foto(page, `${theme}-disco-busca`);
    await query.press("Enter");
    await expect(page.locator("#biblioteca h1")).toHaveText("Detalhes do livro");
    await expect(project).toContainText("Caderno de viagem");
    expect(catalog).toHaveLength(0);
  });
}

test("Motor local · mantém a capa se o recorte falhar e troca nos dois sentidos", async ({
  page,
}) => {
  test.setTimeout(60000);
  await abrir(page, "claro", "disco");
  const form = dialog(page);
  const book = botao(page, "Mar aberto");
  const image = book.locator("img[data-pronta=true]");
  const catalog = async () => {
    await botao(form, "Buscar na internet").click();
    await form.getByRole("button", { name: /Escolher capa de Mar aberto/ }).click();
    await expect(form).toContainText("Capa da internet");
  };
  const reload = async () => {
    await page.reload();
    await link(page, "Biblioteca").click();
    await expect(book).toBeVisible();
  };
  await add(page).click();
  await form.getByLabel("Título").fill("Mar aberto");
  await catalog();
  await botao(form, "Adicionar ao painel").click();
  await expect(image).toHaveAttribute("src", "/api/v1/capas/731");
  for (const fail of [true, false]) {
    await book.click();
    await botao(page, "Editar Mar aberto").click();
    await botao(form, "Escolher foto").click();
    const crop = page.getByRole("dialog", { name: "Recortar foto da capa" });
    await botao(crop, "Aplicar recorte").click();
    await expect(crop).toBeHidden();
    await expect(form).toContainText("Foto própria");
    if (fail) await page.evaluate(() => Reflect.get(window, "recusarRecorte")());
    await botao(form, "Salvar").click();
    if (fail) await expect(form).toContainText("Sua capa anterior foi mantida.");
    else await expect(form).toBeHidden();
    await reload();
    if (fail) await expect(image).toHaveAttribute("src", "/api/v1/capas/731");
    else await expect(image).toHaveAttribute("src", /^\/api\/v1\/fotos\//);
  }
  await book.click();
  await botao(page, "Editar Mar aberto").click();
  await catalog();
  await botao(form, "Salvar").click();
  await expect(form).toBeHidden();
  await reload();
  await expect(image).toHaveAttribute("src", "/api/v1/capas/731");
});

