// capturas: mc30-01ms88be --project=memoria --project=safari --data-de-hoje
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
  pasta?: ReturnType<typeof pastaDeTeste>,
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
async function trashCourse(page: Page) {
  const modal = page.getByRole("dialog");
  await botao(page, "Excluir curso").click();
  await botao(modal, "Excluir curso").click();
  await expect(modal).toBeHidden();
  await expect(studyHeading(page)).toHaveText("Estudos");
  await botao(page, "Excluídas").press("Enter");
  await expect(studyHeading(page)).toHaveText("Excluídas");
}

for (const tema of ["claro", "grafite"] as const) {
  test(`Estudos · teclado, gravação recusada, restaurar e esvaziar · ${tema}`, async ({ page }) => {
    const disk = await abrir(page, tema);
    await page.context().setOffline(true);
    const modal = page.getByRole("dialog");
    await link(page, "Estudos").press("Enter");
    await expect(studyHeading(page)).toBeFocused();
    await expect(page.locator(".estudos-destaque")).toContainText("Você ainda não criou um curso.");
    await foto(page, `${tema}-estudos-inicio`);
    await newCourse(page, "Oficina");
    await botao(page, "Renomear curso").press("Enter");
    const name = modal.getByLabel("Nome do curso");
    await name.fill(studyCourse);
    disk.falharNaProximaGravacao("no_meio");
    await name.press("Enter");
    await expect(modal.getByRole("alert")).toContainText("Não foi possível salvar");
    await expect(name).toHaveValue(studyCourse);
    await foto(page, `${tema}-estudos-falha`);
    await name.press("Enter");
    await expect(modal).toBeHidden();
    await expect(studyHeading(page)).toHaveText(studyCourse);
    await trashCourse(page);
    await expect(botao(page, `Restaurar ${studyCourse}`)).toBeVisible();
    await page.reload();
    await link(page, "Estudos").press("Enter");
    await botao(page, "Excluídas").press("Enter");
    await botao(page, `Restaurar ${studyCourse}`).press("Enter");
    await expect(page.locator("#estudos")).toContainText("Nenhum curso excluído.");
    await botao(page, "Estudos").press("Enter");
    await expect(botao(page, "Excluídas")).toBeFocused();
    await expect(botao(page, `Abrir curso ${studyCourse}`)).toBeVisible();
    await newCourse(page, "Curso de teste");
    await trashCourse(page);
    const empty = botao(page, "Esvaziar");
    await empty.press("Enter");
    await expect(botao(modal, "Cancelar")).toBeFocused();
    await expect(modal).toContainText("Isso não tem volta.");
    await foto(page, `${tema}-estudos-esvaziar`);
    await page.keyboard.press("Escape");
    await expect(empty).toBeFocused();
    await expect(botao(page, "Restaurar Curso de teste")).toBeVisible();
    await empty.press("Enter");
    await botao(modal, "Esvaziar").press("Enter");
    await expect(modal).toBeHidden();
    await expect(page.locator("#estudos")).toContainText("Nenhum curso excluído.");
    await page.reload();
    await link(page, "Estudos").click();
    await expect(botao(page, `Abrir curso ${studyCourse}`)).toBeVisible();
    await botao(page, "Excluídas").click();
    await expect(page.locator("#estudos")).toContainText("Nenhum curso excluído.");
  });

  test(`Estudos · curso, vínculo e volta do projeto · ${tema}`, async ({ page }) => {
    page.setDefaultTimeout(7500);
    await abrir(page, tema);
    await page.context().setOffline(true);
    const modal = page.getByRole("dialog");
    await link(page, "Projetos").click();
    await botao(page, "Novo projeto").click();
    await modal.getByLabel("Nome do projeto").fill("Ateliê");
    await botao(modal, "Farol").click();
    await botao(modal, "Salvar").click();
    await expect(modal).toBeHidden();
    await expect(page.locator("#projetos h1")).toHaveText("Ateliê");
    await link(page, "Estudos").click();
    await newCourse(page);
    await botao(page, "Vincular a projeto").press("Enter");
    await expect(botao(modal, "Ateliê")).toBeVisible();
    await botao(modal, "Ateliê").press("Enter");
    await expect(modal).toBeHidden();
    await botao(page, "Ver projeto").press("Enter");
    await expect(page.locator("#projetos h1")).toHaveText("Ateliê");
    await expect(link(page, studyCourse)).toBeVisible();
    await link(page, studyCourse).press("Enter");
    await expect(studyHeading(page)).toHaveText(studyCourse);
    await expect(studyHeading(page)).toBeFocused();
    await expect(botao(page, "Ver projeto")).toBeVisible();
    await page.setViewportSize({ width: 420, height: 740 });
    await page.locator("#estudos").evaluate((el) => {
      el.scrollTop = 0;
    });
    const rename = botao(page, "Renomear curso");
    await expect(rename).toBeInViewport({ ratio: 0.99 });
    await expect
      .poll(() =>
        rename.evaluate(
          (btn) =>
            btn.getBoundingClientRect().bottom <=
            (btn.closest("header")?.getBoundingClientRect().bottom ?? 0),
        ),
      )
      .toBe(true);
    await foto(page, `${tema}-estudos-estreita`);
  });

  test(`Estudos · plano na Agenda e sessão no hábito · ${tema}`, async ({ page }) => {
    await page.clock.setFixedTime(new Date("2027-01-11T13:00:00Z"));
    await abrir(page, tema);
    await page.context().setOffline(true);
    const modal = page.getByRole("dialog");
    await link(page, "Hábitos").click();
    await botao(page, "Criar hábito").click();
    await modal.getByLabel("Nome do hábito").fill("Praticar gravura");
    await botao(modal, "Salvar").click();
    await expect(modal).toBeHidden();
    await link(page, "Estudos").click();
    await newCourse(page);
    await page.locator(".estudos-habito select").selectOption({ label: "Praticar gravura" });
    await botao(page, "Vincular hábito").click();
    await expect(botao(page, "Desvincular hábito")).toBeVisible();
    await botao(page, "Nova matéria").click();
    await modal.getByLabel("Nome da matéria").fill("Xilogravura");
    await modal.getByLabel("Assunto atual").fill("Matrizes e impressão");
    await botao(modal, "Salvar").click();
    await botao(page, "Adicionar aulas a Xilogravura").click();
    await modal.getByLabel("Quantidade").fill("3");
    await botao(modal, "Adicionar").click();
    await expect(page.locator(".estudos-aulas li")).toHaveCount(3);
    await botao(page, "Criar plano").click();
    await modal.getByLabel("Data da prova").fill("2027-01-25");
    await foto(page, `${tema}-estudos-plano`);
    await botao(modal, "Ver prévia").click();
    await botao(page, "Adicionar à Agenda").click();
    await expect(botao(page, "Ver plano")).toBeVisible();
    await botao(page, "Ver agenda").click();
    const event = page
      .locator(".agenda-grade")
      .getByRole("button", { name: /Aula 1/ })
      .first();
    await expect(event).toBeVisible();
    await event.scrollIntoViewIfNeeded();
    await foto(page, `${tema}-estudos-agenda`);
    await link(page, "Estudos").click();
    await botao(page, `Abrir curso ${studyCourse}`).click();
    await page.locator(".estudos-proxima").filter({ hasText: "Aula 1" }).first().click();
    await expect(botao(modal, "Concluir sessão")).toBeEnabled();
    await foto(page, `${tema}-estudos-sessao`);
    await botao(modal, "Concluir sessão").click();
    await expect(modal).toBeHidden();
    await link(page, "Hábitos").click();
    // A marca pertence à sessão. O botão alterna apenas a marca manual.
    const mark = page
      .locator("#habitos button.habito-caixa")
      .and(page.getByRole("button", { name: /Praticar gravura, .+, hoje: marcado pelo estudo/ }));
    await expect(mark).toBeVisible();
    await expect(mark).toHaveAttribute("aria-pressed", "false");
    await foto(page, `${tema}-estudos-habito`);
  });
}

