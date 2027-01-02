// capturas: mc30-01ms9091bg --project=memoria --project=safari --data-de-hoje
/** A entrada de produção. Só o disco, as fotos e o transporte são de teste. */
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

async function abrir(
  page: Page,
  tema: "claro" | "grafite" = "claro",
  pasta: ReturnType<typeof pastaDeTeste> = pastaDeTeste(),
) {
  erros.length = 0;
  const disco = armazemDoMac();
  const preview =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFAAH/VscvDQAAAABJRU5ErkJggg==";
  const photos = new Map<string, string>();
  let dropReceipt = true;
  await page.setViewportSize({ width: 1100, height: 720 });
  await page.emulateMedia({
    colorScheme: tema === "grafite" ? "dark" : "light",
    reducedMotion: "reduce",
  });
  page.on("pageerror", (e) => erros.push(e.message));
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (
      url.origin === origem &&
      url.pathname.startsWith("/api/v1/fotos/") &&
      [...photos.values()].includes(url.pathname.slice("/api/v1/fotos/".length))
    )
      return route.fulfill({ body: Buffer.from(preview, "base64"), contentType: "image/png" });
    const body = arquivos.get(url.pathname);
    if (url.origin !== origem || !body) {
      erros.push(url.pathname);
      return route.abort();
    }
    const contentType = url.pathname.endsWith(".html")
      ? "text/html; charset=utf-8"
      : url.pathname.endsWith(".webp")
        ? "image/webp"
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
      purpose?: string;
      owner_id?: string;
      previous_id?: string | null;
      photo_id?: string;
      action: string;
      revisao: string;
      mudancas: Parameters<typeof disco.porta.gravar>[1];
    }) => {
      const contract = "ponte-mac/v1";
      if (mensagem.type === "fotos") {
        const { owner_id: id, action } = mensagem;
        if (!id || mensagem.purpose !== "capa_projeto") throw Error("Destino da foto");
        const current = photos.get(id) ?? null;
        if (action === "ler") return { contract, ok: true, data: current };
        if (action === "escolher")
          return {
            contract,
            ok: true,
            data: {
              id: crypto.randomUUID(),
              width: 2000,
              height: 1600,
              thumbnail: `data:image/png;base64,${preview}`,
            },
          };
        if (action === "recortar") return { contract, ok: true, data: crypto.randomUUID() };
        if (action === "descartar") return { contract, ok: true, data: null };
        if (mensagem.previous_id !== current) throw Error("Referência incorreta");
        if (action === "remover") {
          photos.delete(id);
          return { contract, ok: true, data: null };
        }
        if (action === "aplicar" && mensagem.photo_id) {
          photos.set(id, mensagem.photo_id);
          if (dropReceipt) {
            dropReceipt = false;
            throw Error("Confirmação perdida");
          }
          return { contract, ok: true, data: mensagem.photo_id };
        }
      }
      if (mensagem.type === "notas" && pasta) return pasta.responder(mensagem);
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
  return { ...disco, photos };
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
      [...document.querySelectorAll("main, .menu, body")]
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => [el.id || el.className, el.scrollWidth, el.clientWidth]),
    ),
    nome,
  ).toEqual([]);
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
  await expect(page.locator('aside a[href="#agenda"]')).toHaveCount(1);
  const tecla = (key: string) => page.keyboard.press(key);
  await tecla("Tab");
  await expect(botao(page, "Abrir menu")).toBeFocused();
  await tecla("Space");
  await tecla("ArrowDown");
  await expect(link(page, "Painel")).toBeFocused();
  await tecla("ArrowDown");
  await expect(link(page, "Tarefas")).toBeFocused();
  await tecla("ArrowDown");
  await expect(link(page, "Notas")).toBeFocused();
  await tecla("ArrowDown");
  await expect(link(page, "Projetos")).toBeFocused();
  await tecla("ArrowDown");
  await expect(link(page, "Agenda")).toBeFocused();
  await tecla("ArrowDown");
  await expect(link(page, "Hábitos")).toBeFocused();
  await tecla("ArrowDown");
  await expect(link(page, "Estudos")).toBeFocused();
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
  await expect(botao(page, "Buscar no aplicativo")).toBeFocused();
  await tecla("Tab");
  await expect(botao(page, "Captura rápida")).toBeFocused();
  await tecla("Tab");
  await expect(link(page, "Painel")).toBeFocused();
  await tecla("ArrowDown");
  await expect(link(page, "Tarefas")).toBeFocused();
  await tecla("Enter");
  await expect(page.locator("#tarefas h1")).toBeFocused();
  expect(disco.gravacoes).toHaveLength(4);
});

for (const tema of ["claro", "grafite"] as const) {
  test(`Menu · ${tema} · os quatro formatos e só as áreas prontas`, async ({ page }) => {
    await abrir(page, tema);
    await criar(page, "Revisar o roteiro da oficina");
    await criar(page, "Separar os livros para doação");
    await criar(page, "Escolher o papel do convite");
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

}
function pastaDeTeste() {
  const pasta = pastaEmMemoria();
  const ponte = ponteEmMemoria(pasta, new EventTarget());
  const abertos: string[] = [];
  let cancelar = true;
  let mostradas = 0;
  return {
    ...pasta,
    abertos,
    mostradas: () => mostradas,
    async responder(pedido: { action: string; caminho?: string }) {
      const ok = (data: unknown = null) => ({ contract: "ponte-mac/v1", ok: true, data });
      switch (pedido.action) {
        case "escolher":
          if (cancelar) {
            cancelar = false;
            return ok();
          }
          pasta.situar("disponivel");
          return ok(await pasta.porta.situacao());
        case "mostrar":
          mostradas++;
          return ok();
        case "abrirFora":
          abertos.push(pedido.caminho ?? "");
          return ok();
        case "parar":
          return ok();
        default:
          return ponte.canal.postMessage(pedido);
      }
    },
  };
}

const avisarMudanca = (page: Page) =>
  page.evaluate(() => {
    window.dispatchEvent(new Event("casca:notasAlteradas"));
  });
const fecharJanela = (page: Page) =>
  page.evaluate(async () => {
    const fechar = Reflect.get(window, "salvarAntesDeFechar");
    if (typeof fechar !== "function") throw new Error("A janela não encontrou a gravação de Notas");
    return await fechar();
  });
const cartao = (page: Page, titulo: string) =>
  page.locator(".notas-cartao").filter({ hasText: titulo });
const texto = (page: Page) => page.getByRole("textbox", { name: "Texto da nota" });
const original =
  "Levar o caderno de campo.\n\n## Materiais\n\n- Papel de algodão\n- Lápis de cor\n- Pincel\n";
const tabela = "| Cor | Mistura |\n| --- | --- |\n| Verde | Azul e amarelo |\n";

for (const tema of ["claro", "grafite"] as const) {
  test(`Painel · ${tema} · foto sem recibo, gravura, cancelamento, troca e exclusão definitiva`, async ({
    page,
  }) => {
    const { photos } = await abrir(page, tema);
    const dialog = page.getByRole("dialog");
    const image = page.locator('.projetos-pasta-capa img[src^="/api/v1/fotos/"]');
    await link(page, "Painel").click();
    await expect(page.locator("#painel h1")).toBeFocused();
    await botao(page, "Ver projetos").click();
    await botao(page, "Novo projeto").click();
    await dialog.getByLabel("Nome do projeto").fill("Coleção de mapas");
    await botao(dialog, "Baleia").click();
    await botao(dialog, "Salvar").click();
    await expect(page.locator("[data-cena=baleia]")).toBeVisible();
    await botao(page, "Escolher capa").click();
    await botao(dialog, "Escolher foto").click();
    await botao(dialog, "Aplicar recorte").click();
    await expect(image).toBeVisible();
    expect(photos.size).toBe(1);
    const previous = await image.getAttribute("src");
    await botao(page, "Editar projeto").click();
    await botao(dialog, "Farol").click();
    await botao(dialog, "Salvar").click();
    await expect(page.locator("[data-cena=farol]")).toBeVisible();
    await botao(page, "Editar projeto").click();
    await botao(dialog, "Foto guardada").click();
    await botao(dialog, "Salvar").click();
    await expect(image).toHaveAttribute("src", previous ?? "");
    await botao(page, "Escolher capa").click();
    await botao(dialog, "Remover foto").click();
    await botao(dialog, "Cancelar").click();
    await expect(image).toHaveAttribute("src", previous ?? "");
    await botao(page, "Escolher capa").click();
    await botao(dialog, "Trocar foto").click();
    await botao(dialog, "Aplicar recorte").click();
    await expect(dialog).toHaveCount(0);
    await expect(image).not.toHaveAttribute("src", previous ?? "");
    await page.reload();
    await link(page, "Painel").click();
    await expect(image).toBeVisible();
    await botao(page, "Abrir projeto Coleção de mapas").click();
    await botao(page, "Excluir").click();
    await botao(dialog, "Excluir").click();
    await botao(page, "Excluídas").click();
    await expect(botao(page, "Restaurar Coleção de mapas")).toBeVisible();
    expect(photos.size).toBe(1);
    await botao(page, "Esvaziar").click();
    await botao(dialog, "Esvaziar").click();
    await expect.poll(() => photos.size).toBe(0);
  });
  test(`Painel · ${tema} · abre a ocorrência armazenada e restaura a reserva da tarefa`, async ({
    page,
  }) => {
    await abrir(page, tema);
    await link(page, "Painel").click();
    await botao(page, "Adicionar compromisso").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Título", { exact: true }).fill("Estudo de cor");
    await botao(dialog, "Mais opções").click();
    await dialog.getByLabel("Repetição", { exact: true }).selectOption("daily");
    await botao(dialog, "Salvar compromisso").click();
    await expect(dialog).toHaveCount(0);
    const next = page.locator("#painel .agenda-compromisso").filter({ hasText: "Estudo de cor" });
    await expect(next.first()).toBeVisible();
    await next.first().click();
    await expect(page.locator("#agenda h1")).toBeVisible();
    await expect(dialog.getByLabel("Título", { exact: true })).toHaveValue("Estudo de cor");
    await page.keyboard.press("Escape");
    await link(page, "Tarefas").click();
    await criar(page, "Imprimir o cartaz");
    await botao(page, "Imprimir o cartaz").click();
    await botao(page, "Reservar tempo").click();
    const when = page.getByRole("dialog", { name: "Reservar tempo" });
    await when.getByLabel("Horário", { exact: true }).fill("11:00");
    await botao(when, "Reservar horário").click();
    await expect(page.getByText("Horário reservado.")).toBeVisible();
    await page.keyboard.press("Escape");
    await link(page, "Agenda").click();
    const block = page
      .locator(".agenda-grade")
      .getByRole("button", { name: /^Imprimir o cartaz,/ });
    await block.click();
    await botao(dialog, "Excluir").click();
    await botao(dialog, "Excluir compromisso").click();
    await expect(block).toHaveCount(0);
    await botao(page, "Excluídas").click();
    await botao(page, "Restaurar Imprimir o cartaz").click();
    await expect(page.getByText("Nenhum evento excluído.")).toBeVisible();
    await botao(page, "Voltar à agenda").click();
    await expect(block).toHaveAccessibleName(/11:00.*Reserva de tempo/);
  });
}

const studyCourse = "Oficina de gravura";
const studyHeading = (page: Page) => page.locator("#estudos h1");
async function newCourse(page: Page, title = studyCourse) {
  const modal = page.getByRole("dialog");
  await botao(page, "Novo curso").press("Enter");
  await modal.getByLabel("Nome do curso").fill(title);
  await botao(modal, "Criar").press("Enter");
  await expect(modal).toBeHidden();
  await expect(studyHeading(page)).toHaveText(title);
}
// Percurso local de captura, leitura dos originais e organização da primeira tela.
const quickText = (page: Page) => page.getByLabel("Texto da captura");
const results = (page: Page) => page.locator(".busca-linha");
async function searchFor(page: Page, term: string) {
  await page.keyboard.press("Control+k");
  const search = page.getByRole("combobox", { name: "Buscar no aplicativo" });
  await expect(search).toBeFocused();
  await search.fill(term);
  await expect(results(page).first()).toBeVisible();
  return search;
}

async function quickCapture(page: Page, line: string) {
  await page.keyboard.press("Alt+Shift+c");
  await expect(quickText(page)).toBeFocused();
  await quickText(page).fill(line);
  await quickText(page).press("Control+Enter");
  await expect(page.locator(".quick-note")).toContainText(line);
}

for (const tema of ["claro", "grafite"] as const) {
  test(`Captura · teclado, rascunho, arquivo e exclusão a pedido · ${tema}`, async ({ page }) => {
    test.setTimeout(60000);
    await abrir(page, tema);
    const modal = page.getByRole("dialog");
    const press = async (name: string) => {
      const target = botao(modal, name);
      await expect(target).toBeEnabled();
      await target.focus();
      await expect(target).toBeFocused();
      await page.keyboard.press("Enter");
    };
    await page.keyboard.press("Alt+Shift+c");
    await press("Guardar");
    await expect(modal.getByRole("alert")).toContainText("Escreva");
    await quickText(page).fill("Tinta para a prensa");
    expect(await fecharJanela(page)).toBe(false);
    await page.keyboard.press("Escape");
    await expect(botao(modal, "Cancelar")).toBeFocused();
    await press("Cancelar");
    await expect(quickText(page)).toHaveValue("Tinta para a prensa");
    await quickText(page).press("Control+Enter");
    await press("Editar");
    await quickText(page).fill("Tinta de impressão");
    await page.keyboard.press("Escape");
    await expect(modal).toHaveAccessibleName("Descartar alterações?");
    expect(await fecharJanela(page)).toBe(false);
    await press("Cancelar");
    await expect(quickText(page)).toHaveValue("Tinta de impressão");
    await press("Salvar");
    await expect(modal).toContainText("Captura atualizada.");
    await expect(page.locator(".quick-note")).toHaveText("Tinta de impressão");
    await press("Arquivar");
    await expect(modal).toContainText("Captura arquivada.");
    await press("Arquivadas");
    await foto(page, `${tema}-captura-arquivo`);
    await press("Desarquivar");
    await expect(modal).toContainText("Captura desarquivada.");
    await press("Pendentes");
    await press("Excluir");
    await expect(modal).toContainText("Captura em Excluídas.");
    await press("Excluídas");
    await press("Restaurar");
    await expect(modal).toContainText("Captura restaurada.");
    await press("Pendentes");
    await press("Excluir");
    await expect(modal).toContainText("Captura em Excluídas.");
    await press("Excluídas");
    await press("Esvaziar");
    await expect(botao(modal, "Cancelar")).toBeFocused();
    await expect(modal).toContainText("Não tem volta.");
    await foto(page, `${tema}-captura-esvaziar`);
    await page.keyboard.press("Escape");
    await expect(modal).toHaveAccessibleName("Captura rápida");
    await expect(botao(modal, "Esvaziar")).toBeFocused();
    await expect(page.locator(".quick-note")).toHaveText("Tinta de impressão");
    await press("Esvaziar");
    await expect(botao(modal, "Cancelar")).toBeFocused();
    await press("Esvaziar");
    await expect(modal).toContainText("Nenhuma captura excluída.");
    await page.keyboard.press("Escape");
    await expect(modal).toBeHidden();
    expect(await fecharJanela(page)).toBe(true);
  });

  test(`Captura · tarefa, busca, desfazer e transformar em nota · ${tema}`, async ({ page }) => {
    test.setTimeout(60000);
    await abrir(page, tema);
    const modal = page.getByRole("dialog");
    const title = "Gravar o canário";
    await quickCapture(page, title);
    await botao(modal, "Converter").click();
    await expect(modal.getByLabel("Converter em")).toBeFocused();
    await foto(page, `${tema}-captura-converter`);
    await botao(modal, "Converter").click();
    await expect(botao(modal, "Desfazer conversão")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(modal).toBeHidden();
    const search = await searchFor(page, "canario");
    await expect(results(page).first()).toContainText(title);
    await search.press("Enter");
    await expect(page.locator(".tarefa-titulo textarea")).toHaveValue(title);
    await botao(modal, "Fechar").click();
    await expect(modal).toBeHidden();
    await botao(page, "Captura rápida").click();
    await botao(modal, "Convertidas").click();
    await botao(modal, "Desfazer conversão").click();
    await expect(modal).toContainText("Conversão desfeita.");
    await botao(modal, "Converter").click();
    await modal.getByLabel("Converter em").selectOption("nota");
    await expect(modal.getByLabel("Caderno")).toBeVisible();
    await botao(modal, "Converter").click();
    await botao(modal, "Abrir nota").click();
    await expect(page.locator("#notas")).toContainText(title);
    await expect(texto(page)).toBeVisible();
    await searchFor(page, "canario");
    await expect(results(page)).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(modal).toBeHidden();
    await expect(texto(page)).toBeVisible();
  });

  test(`Panorama · ordem, ocultar e abrir o resultado da semana · ${tema}`, async ({ page }) => {
    test.setTimeout(60000);
    const pasta = pastaDeTeste();
    pasta.porFora.escrever("Ateliê/Andorinhas.md", "Separar imagens para a gravura.");
    await abrir(page, tema, pasta);
    const modal = page.getByRole("dialog");
    await link(page, "Notas").click();
    await expect(cartao(page, "Andorinhas")).toBeVisible();
    await link(page, "Painel").click();
    const blocks = page.locator(".overview-grid > [data-block]");
    await expect(blocks).toHaveCount(6);
    await expect(page.locator(".priorities")).toContainText("Seu dia");
    await expect(blocks.last()).toContainText("Andorinhas");
    await botao(page, "Adicionar compromisso").click();
    await modal.getByLabel("Título", { exact: true }).fill("Visita ao ateliê");
    await botao(modal, "Salvar compromisso").click();
    await expect(modal).toBeHidden();
    await botao(page, "Organizar Painel").press("Enter");
    await botao(modal, "Subir Agenda").press("Enter");
    await modal.getByRole("checkbox", { name: "Estudos", exact: true }).press("Space");
    await foto(page, `${tema}-painel-ordem`);
    await botao(modal, "Salvar").press("Enter");
    await expect(modal).toBeHidden();
    await expect(blocks).toHaveCount(5);
    await page.reload();
    await link(page, "Painel").click();
    await expect(blocks.first()).toHaveAttribute("data-block", "agenda");
    await expect(blocks).toHaveCount(5);
    await expect(page.locator('[data-block="estudos"]')).toHaveCount(0);
    await searchFor(page, "visita");
    await page.keyboard.press("Enter");
    await expect(modal).toContainText("Visita ao ateliê");
    await botao(modal, "Ver semana").click();
    await expect(modal).toBeHidden();
    await expect(page.locator("#agenda h1")).toHaveCount(1);
    await expect(page.locator("#agenda h1")).toBeVisible();
    await link(page, "Painel").click();
    await page.setViewportSize({ width: 390, height: 780 });
    await foto(page, `${tema}-panorama-estreito`);
    await botao(page, "Capturar").click();
    await quickText(page).fill("Verificar a paleta do ateliê");
    await foto(page, `${tema}-captura-estreita`);
    await quickText(page).press("Control+Enter");
    await expect(page.locator(".quick-note")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(modal).toBeHidden();
    await searchFor(page, "andorinhas");
    await foto(page, `${tema}-busca-estreita`);
    await page.keyboard.press("Enter");
    await expect(texto(page)).toContainText("Separar imagens");
  });

  test(`Panorama · curso, sessão e busca por hábito · ${tema}`, async ({ page }) => {
    test.setTimeout(60000);
    await abrir(page, tema);
    const modal = page.getByRole("dialog");
    await link(page, "Hábitos").click();
    await botao(page, "Criar hábito").click();
    await modal.getByLabel("Nome do hábito").fill("Desenhar paisagens");
    await botao(modal, "Salvar").click();
    await expect(modal).toBeHidden();
    await link(page, "Estudos").click();
    await newCourse(page);
    await botao(page, "Nova matéria").click();
    await modal.getByLabel("Nome da matéria").fill("Xilogravura");
    await modal.getByLabel("Assunto atual").fill("Matrizes e impressão");
    await botao(modal, "Salvar").click();
    await expect(modal).toBeHidden();
    await link(page, "Painel").click();
    await expect(page.locator('[data-block="estudos"]')).toContainText(studyCourse);
    await expect(page.locator('[data-block="habitos"]')).toContainText("Desenhar paisagens");
    await foto(page, `${tema}-panorama`);
    await quickCapture(page, "Praticar a matriz em madeira");
    await botao(modal, "Converter").click();
    await modal.getByLabel("Converter em").selectOption("sessao_de_estudo");
    await modal.locator('[name="course"]').selectOption({ label: studyCourse });
    await modal.locator('[name="subject"]').selectOption({ label: "Xilogravura" });
    await foto(page, `${tema}-captura-sessao`);
    await botao(modal, "Converter").click();
    await expect(modal).toContainText("Captura convertida.");
    await page.keyboard.press("Escape");
    await expect(modal).toBeHidden();
    await searchFor(page, "paisagens");
    await page.keyboard.press("Enter");
    await expect(modal.getByLabel("Nome do hábito")).toHaveValue("Desenhar paisagens");
    await page.keyboard.press("Escape");
    await expect(modal).toBeHidden();
    await searchFor(page, "oficina");
    await page.keyboard.press("Enter");
    await expect(studyHeading(page)).toHaveText(studyCourse);
  });
}

for (const tema of ["claro", "grafite"] as const) {
  test(`Panorama · dia completo e busca geral com setas · ${tema}`, async ({ page }) => {
    test.setTimeout(60000);
    await page.clock.setFixedTime(new Date("2027-01-11T13:00:00Z"));
    const pasta = pastaDeTeste();
    pasta.porFora.escrever("Caderno de campo.md", "Mapear as trilhas da serra.");
    pasta.porFora.escrever("Ateliê/Pigmentos.md", "Testar a aquarela na varanda.");
    await abrir(page, tema, pasta);
    const modal = page.getByRole("dialog");
    const title = "Atlas das marés";
    await criar(page, "Preparar pranchas do atlas");
    await criar(page, "Escolher as tintas");
    await link(page, "Notas").click();
    await expect(cartao(page, "Caderno de campo")).toBeVisible();
    await link(page, "Hábitos").click();
    await botao(page, "Criar hábito").click();
    await modal.getByLabel("Nome do hábito").fill("Desenhar");
    await botao(modal, "Salvar").click();
    await expect(modal).toBeHidden();
    await link(page, "Estudos").click();
    await newCourse(page);
    await link(page, "Painel").click();
    await botao(page, "Adicionar compromisso").click();
    await modal.getByLabel("Título", { exact: true }).fill("Visita à gráfica");
    await botao(modal, "Mais opções").click();
    await modal.getByLabel("Repetição", { exact: true }).selectOption("daily");
    await botao(modal, "Salvar compromisso").click();
    await expect(modal).toBeHidden();
    await botao(page, "Ver projetos").click();
    await botao(page, "Novo projeto").click();
    await modal.getByLabel("Nome do projeto").fill(title);
    await botao(modal, "Baleia").click();
    await botao(modal, "Salvar").click();
    await expect(page.locator("[data-cena=baleia]")).toBeVisible();
    await link(page, "Painel").click();
    await expect(page.locator('[data-block="notas"]')).toContainText("Pigmentos");
    await expect(page.locator('[data-block="tarefas"]')).toContainText("Escolher as tintas");
    await expect(page.locator(".priorities button").first()).toBeVisible();
    await expect(botao(page, `Abrir projeto ${title}`)).toBeVisible();
    await expect(page.locator('[data-block="estudos"]')).toContainText(studyCourse);
    await expect(page.locator('[data-block="habitos"]')).toContainText("Desenhar");
    for (const [width, height] of [
      [1360, 852],
      [1100, 720],
      [900, 600],
    ] as const) {
      await page.setViewportSize({ width, height });
      await foto(page, `${tema}-painel-${width}`);
    }
    await page.setViewportSize({ width: 1100, height: 720 });
    const input = await searchFor(page, "atlas");
    await expect(results(page)).toHaveCount(2);
    await expect(results(page).first()).toHaveAttribute("aria-selected", "true");
    await input.press("ArrowDown");
    await expect(results(page).last()).toHaveAttribute("aria-selected", "true");
    await foto(page, `${tema}-busca-geral`);
    if (!(await results(page).last().textContent())?.includes(title)) await input.press("ArrowUp");
    await input.press("Enter");
    await expect(page.locator("#projetos h1")).toHaveText(title);
  });
}

