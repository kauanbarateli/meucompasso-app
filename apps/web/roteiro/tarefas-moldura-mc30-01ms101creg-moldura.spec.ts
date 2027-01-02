// capturas: mc30-01ms101creg --project=memoria --project=safari --data-de-hoje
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
  await page.getByRole("button", { name: "Pular configuração" }).click();
  await expect(page.locator(".tarefas-vazia")).toBeVisible();
  disco.gravacoes.length = 0; // Só as gravações a partir da abertura de Tarefas.
  await expect(page.locator(".menu-assinatura")).toBeVisible();
  return { ...disco, photos };
}

test.afterEach(() => expect(erros).toEqual([]));

async function foto(page: Page, nome: string) {
  await expect(page.locator("body")).not.toContainText(
    /30 dias|sincroniz|ClickUp|em breve|em conflito|entrar|conta(?!s a pagar)|envio|outro aparelho/i,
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
  await expect(link(page, "Biblioteca")).toBeFocused();
  await tecla("ArrowDown");
  await expect(link(page, "Finanças")).toBeFocused();
  await tecla("ArrowDown");
  await expect(link(page, "Ajustes")).toBeFocused();
  await tecla("Enter");
  await expect(page.locator("#ajustes h1")).toBeFocused();
  await tecla("Tab");
  await expect(botao(page, "Cópia de segurança")).toBeFocused();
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
  for (let i = 0; i < 6; i++) await tecla("Shift+Tab");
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
  await expect(botao(page, "Avisos")).toBeFocused();
  await tecla("Tab");
  await expect(link(page, "Painel")).toBeFocused();
  await tecla("ArrowDown");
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
    await expect(link(page, "Biblioteca")).toBeVisible();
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
    await expect(link(page, "Finanças")).toBeVisible();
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
  test(`Notas · ${tema} · escolha, cancelamento e perda de acesso`, async ({ page }) => {
    const pasta = pastaDeTeste();
    pasta.situar("sem_pasta");
    pasta.porFora.escrever("Passeio.md", original);
    await abrir(page, tema, pasta);
    await link(page, "Notas").click();
    const escolher = botao(page, "Escolher pasta");
    await expect(page.getByText(/Escolha uma pasta ou crie/)).toBeVisible();
    await expect(page.getByText(/não são cifrados/)).toBeVisible();
    await foto(page, `${tema}-primeiro-uso`);
    await escolher.click();
    await expect(escolher).toBeEnabled();
    await escolher.click();
    await expect(cartao(page, "Passeio")).toBeVisible();
    pasta.situar("ausente");
    await avisarMudanca(page);
    await expect(page.getByText("A pasta das notas não foi encontrada")).toBeVisible();
    await expect(page.getByText("Nenhuma nota aqui.")).toHaveCount(0);
    await expect(botao(page, "Nova nota")).toHaveCount(0);
    await foto(page, `${tema}-pasta-ausente`);
    await escolher.click();
    await expect(cartao(page, "Passeio")).toBeVisible();
    expect(pasta.texto("Passeio.md")).toBe(original);
  });

  test(`Notas · ${tema} · alteração de fora mantém o lugar. Conflito guarda os dois textos`, async ({
    page,
  }) => {
    const pasta = pastaDeTeste();
    pasta.porFora.escrever("Passeio.md", original);
    pasta.porFora.escrever("Ateliê/Cores.md", "Testar a aquarela na varanda.");
    pasta.porFora.escrever("Livros.md", "Procurar o guia das aves.");
    await abrir(page, tema, pasta);
    await link(page, "Notas").click();
    await cartao(page, "Passeio").click();
    const editor = texto(page);
    await expect(editor).toContainText("Pincel");
    await foto(page, `${tema}-nota`);
    await editor.focus();
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowRight");
    const posicao = () => editor.evaluate((el) => [getSelection()?.anchorOffset, el.scrollTop]);
    const antes = await posicao();
    pasta.porFora.escrever("Passeio.md", original.replace("Pincel", "Pincel macio"));
    await avisarMudanca(page);
    await expect(editor).toContainText("Pincel macio");
    await expect(editor).toBeFocused();
    expect(await posicao()).toEqual(antes);
    await page.keyboard.press("End");
    await page.keyboard.insertText(" Trazer o mapa.");
    await expect(editor).toContainText("Trazer o mapa.");
    pasta.porFora.escrever("Passeio.md", "Encontrar o grupo na ponte.\n");
    await avisarMudanca(page);
    await expect(editor).toContainText("Trazer o mapa.");
    expect(await fecharJanela(page)).toBe(true);
    await expect(page.getByText(/As duas versões foram guardadas/)).toBeVisible();
    await expect(editor).toContainText("Encontrar o grupo");
    expect(pasta.texto("Passeio.md")).toBe("Encontrar o grupo na ponte.\n");
    expect(pasta.texto("Passeio (cópia de conflito).md")).toContain("Trazer o mapa.");
    await foto(page, `${tema}-conflito`);
    await cartao(page, "Livros").click();
    await expect(editor).toContainText("Procurar o guia das aves");
    await expect(page.getByText(/As duas versões foram guardadas/)).toHaveCount(0);
  });

  test(`Notas · ${tema} · arquivo só para leitura e Finder`, async ({ page }) => {
    const pasta = pastaDeTeste();
    pasta.porFora.escrever("Ateliê/Paleta.md", tabela);
    await abrir(page, tema, pasta);
    await link(page, "Notas").click();
    await cartao(page, "Paleta").click();
    await expect(page.locator(".nota-leitura pre")).toContainText("Azul e amarelo");
    await expect(texto(page)).toHaveCount(0);
    await expect(botao(page, "Abrir em outro app")).toBeEnabled();
    await foto(page, `${tema}-leitura`);
    await botao(page, "Mostrar no Finder").click();
    await expect.poll(pasta.mostradas).toBe(1);
    expect(pasta.texto("Ateliê/Paleta.md")).toBe(tabela);
  });

  test(`Notas · ${tema} · confirmar é obrigatório e só esvazia as excluídas`, async ({ page }) => {
    const pasta = pastaDeTeste();
    pasta.porFora.escrever("Passeio.md", original);
    pasta.porFora.escrever(".excluidas/Ensaios.md", "Pensar em outra composição.");
    await abrir(page, tema, pasta);
    await link(page, "Notas").click();
    await cartao(page, "Passeio").click();
    await expect(texto(page)).toContainText("Pincel");
    await botao(page, "Excluídas").click();
    await expect(texto(page)).toHaveCount(0);
    const esvaziar = botao(page, "Esvaziar");
    await expect(page.locator(".notas-excluida")).toContainText("Ensaios");
    await foto(page, `${tema}-excluidas-notas`);
    await esvaziar.click();
    const dialogo = page.getByRole("dialog");
    await expect(dialogo).toContainText("Isso não tem volta.");
    await expect(botao(dialogo, "Cancelar")).toBeFocused();
    await foto(page, `${tema}-esvaziar-notas`);
    await page.keyboard.press("Escape");
    await expect(dialogo).toBeHidden();
    expect(pasta.caminhos()).toHaveLength(2);
    await esvaziar.click();
    await botao(dialogo, "Esvaziar").click();
    await expect(page.getByText("Nada em Excluídas.")).toBeVisible();
    await expect(page.locator("#notas-recentes")).toBeFocused();
    expect(pasta.caminhos()).toEqual(["Passeio.md"]);
    expect(pasta.texto("Passeio.md")).toBe(original);
  });
}

test("Notas · fechar aguarda o último texto antes do prazo automático", async ({ page }) => {
  const pasta = pastaDeTeste();
  await abrir(page, "claro", pasta);
  await link(page, "Notas").click();
  await botao(page, "Nova nota").click();
  await page.getByRole("textbox", { name: "Título" }).fill("Encontro");
  await texto(page).fill("Passar na feira.");
  expect(pasta.caminhos()).toHaveLength(0);
  expect(await fecharJanela(page)).toBe(true);
  expect(pasta.texto("Encontro.md")).toContain("Passar na feira.");
  await page.reload();
  await link(page, "Notas").click();
  await cartao(page, "Encontro").click();
  await expect(texto(page)).toContainText("Passar na feira.");
});

test("Notas · com falha no disco, a janela espera outra tentativa", async ({ page }) => {
  const pasta = pastaDeTeste();
  pasta.porFora.escrever("Passeio.md", original);
  await abrir(page, "claro", pasta);
  await link(page, "Notas").click();
  await cartao(page, "Passeio").click();
  await expect(texto(page)).toContainText("Pincel");
  pasta.cair("gravar", "antes");
  await texto(page).fill("Texto de reserva");
  expect(await fecharJanela(page)).toBe(false);
  await expect(page.locator(".notas-saida")).toContainText("A janela continua aberta.");
  expect(pasta.texto("Passeio.md")).toBe(original);
  await expect(texto(page)).toContainText("Texto de reserva");
  await botao(page, "Tentar salvar").click();
  await expect(page.locator(".notas-saida")).toHaveCount(0);
  expect(pasta.texto("Passeio.md")).toContain("Texto de reserva");
});

test("Notas · fechar com uma nota rápida ainda no diálogo guarda só uma cópia", async ({
  page,
}) => {
  const pasta = pastaDeTeste();
  await abrir(page, "grafite", pasta);
  await link(page, "Notas").click();
  await botao(page, "Nova nota rápida").click();
  await page.getByRole("dialog").getByLabel("Anotação").fill("Buscar papel amanhã");
  expect(pasta.caminhos()).toHaveLength(0);
  expect(await fecharJanela(page)).toBe(true);
  const [arquivo] = pasta.caminhos();
  expect(pasta.caminhos()).toHaveLength(1);
  expect(arquivo && pasta.texto(arquivo)).toContain("Buscar papel amanhã");
});

test("Notas · desconectar o disco durante a escrita mantém o texto pendente", async ({ page }) => {
  const pasta = pastaDeTeste();
  pasta.porFora.escrever("Passeio.md", original);
  await abrir(page, "claro", pasta);
  await link(page, "Notas").click();
  await cartao(page, "Passeio").click();
  await texto(page).fill("Caminhar pela margem");
  pasta.situar("ausente");
  await avisarMudanca(page);
  await expect(botao(page, "Escolher pasta")).toBeVisible();
  expect(await fecharJanela(page)).toBe(false);
  expect(pasta.texto("Passeio.md")).toBe(original);
  pasta.situar("disponivel");
  await botao(page, "Tentar de novo").click();
  await expect(cartao(page, "Passeio")).toBeVisible();
  expect(await fecharJanela(page)).toBe(true);
  expect(pasta.texto("Passeio.md")).toContain("Caminhar pela margem");
});

test("Notas · arquivo acima de 512 KiB abre sem edição e fica intacto", async ({ page }) => {
  const pasta = pastaDeTeste();
  const grande = "Anotação de campo\n\n".repeat(30_000);
  pasta.porFora.escrever("Inventário.md", grande);
  await abrir(page, "grafite", pasta);
  await link(page, "Notas").click();
  await cartao(page, "Inventário").click();
  await expect(page.getByText(/O arquivo passa de 512 KiB/)).toBeVisible();
  await expect(texto(page)).toHaveCount(0);
  expect(await fecharJanela(page)).toBe(true);
  expect(pasta.texto("Inventário.md")).toBe(grande);
});

test("Notas · edição em outro app preserva a rolagem de uma nota longa", async ({ page }) => {
  const pasta = pastaDeTeste();
  const longa = Array.from({ length: 80 }, (_, n) => `Página ${n + 1} do diário.`).join("\n\n");
  pasta.porFora.escrever("Diário.md", longa);
  await abrir(page, "claro", pasta);
  await link(page, "Notas").click();
  await cartao(page, "Diário").click();
  await expect(texto(page)).toContainText("Página 80");
  const painel = page.locator("main#notas");
  await painel.evaluate((el) => {
    el.scrollTop = 650;
  });
  const antes = await painel.evaluate((el) => el.scrollTop);
  expect(antes).toBeGreaterThan(0);
  pasta.porFora.escrever("Diário.md", `${longa}\n\nFim do diário.`);
  await avisarMudanca(page);
  await expect(texto(page)).toContainText("Fim do diário.");
  expect(await painel.evaluate((el) => el.scrollTop)).toBe(antes);
});

const diaAtual = (page: Page) => page.locator('#habitos button.habito-caixa[aria-label$=", hoje"]');
const campoHabito = (page: Page) => page.getByRole("dialog").getByLabel("Nome do hábito");

async function abrirHabitos(page: Page, tema: "claro" | "grafite" = "claro") {
  const disco = await abrir(page, tema);
  await page.context().setOffline(true);
  await link(page, "Hábitos").click();
  await expect(link(page, "Hábitos")).toHaveAttribute("aria-current", "page");
  await expect(page.locator("#habitos h1")).toBeFocused();
  await expect(botao(page, "Criar hábito")).toBeVisible();
  await expect(page.locator('[data-comando="habitos.novo"]')).toHaveCount(1);
  await expect(botao(page, "Novo hábito")).toHaveCount(0);
  await expect(page.getByRole("img", { name: "Personagem acenando" })).toBeVisible();
  return disco;
}

async function reabrirHabitos(page: Page) {
  // Os arquivos da página vêm da montagem em memória. Qualquer outro endereço falha.
  await page.reload();
  await expect(page.locator(".menu-assinatura")).toBeVisible();
  await link(page, "Hábitos").click();
  await expect(botao(page, "Personagem")).toBeEnabled();
}

for (const tema of ["claro", "grafite"] as const) {
  test(`Hábitos · ${tema} · do primeiro dia ao arquivo, sem rede`, async ({ page }) => {
    const disco = await abrirHabitos(page, tema);
    await page.setViewportSize({ width: 320, height: 600 });
    await foto(page, `${tema}-habitos-inicio-estreita`);
    await botao(page, "Criar hábito").click({ trial: true });
    await page.setViewportSize({ width: 1360, height: 852 });
    await foto(page, `${tema}-habitos-inicio`);
    await botao(page, "Criar hábito").click();
    const janela = page.getByRole("dialog");
    await campoHabito(page).fill("Caminhar");
    await foto(page, `${tema}-habitos-criar`);
    await botao(janela, "Salvar").click();
    const editar = botao(page, "Caminhar no parque: editar");
    await botao(page, "Caminhar: editar").click();
    await campoHabito(page).fill("Caminhar no parque");
    await janela.getByLabel("Quantas vezes").selectOption("5");
    await botao(janela, "Salvar").click();
    await expect(editar).toBeVisible();
    await expect(page.locator(".habitos-tabela")).toContainText("5 vezes por semana");
    await diaAtual(page).click();
    await expect.poll(() => disco.gravacoes.length).toBe(3);
    await expect(page.getByRole("progressbar")).toHaveAttribute("value", "1");
    await reabrirHabitos(page);
    await expect(diaAtual(page)).toHaveAttribute("aria-pressed", "true");
    await diaAtual(page).click();
    await expect.poll(() => disco.gravacoes.length).toBe(4);
    await reabrirHabitos(page);
    await expect(diaAtual(page)).toHaveAttribute("aria-pressed", "false");
    await editar.click();
    await botao(janela, "Pausar").click();
    await expect(page.locator(".habitos-tabela")).toContainText("Pausado");
    await expect(diaAtual(page)).toHaveCount(0);
    await foto(page, `${tema}-habitos-pausa`);
    await editar.click();
    await botao(janela, "Retomar").click();
    await expect(diaAtual(page)).toBeVisible();
    await editar.press("Enter");
    await botao(janela, "Arquivar").press("Enter");
    const voltar = botao(page, "Desarquivar Caminhar no parque");
    await expect(voltar).toBeFocused();
    await reabrirHabitos(page);
    await expect(voltar).toBeVisible();
    await expect(page.locator(".habitos-tabela")).toHaveCount(0);
    await voltar.click();
    await expect(editar).toBeVisible();
    await botao(page, "Personagem").click();
    await page.setViewportSize({ width: 900, height: 600 });
    await janela.getByText("Cachos", { exact: true }).click();
    await janela.getByText("Anil", { exact: true }).click();
    await expect(janela.locator(".habito-provador .habito-retrato")).toBeInViewport({
      ratio: 0.99,
    });
    await foto(page, `${tema}-habitos-visual`);
    await botao(janela, "Salvar visual").click();
    await expect(janela).toHaveCount(0);
    await reabrirHabitos(page);
    await botao(page, "Personagem").click();
    await expect(radio(page, "Cachos")).toBeChecked();
    await expect(radio(page, "Anil")).toBeChecked();
    await page.keyboard.press("Escape");
    await expect(janela).toHaveCount(0);
    expect(disco.gravacoes).toHaveLength(9);
    await page.setViewportSize({ width: 1360, height: 852 });
    for (const titulo of ["Ler por 20 minutos", "Cuidar das plantas", "Estudar desenho"]) {
      await botao(page, "Novo hábito").click();
      await campoHabito(page).fill(titulo);
      await botao(janela, "Salvar").click();
      await expect(botao(page, `${titulo}: editar`)).toBeVisible();
    }
    await diaAtual(page).nth(0).click();
    await diaAtual(page).nth(1).click();
    await expect.poll(() => disco.gravacoes.length).toBe(14);
    await reabrirHabitos(page);
    await expect(page.locator('.habitos-tabela [aria-pressed="true"]')).toHaveCount(2);
    await expect(page.getByRole("img", { name: "Personagem radiante" })).toBeVisible();
    await foto(page, `${tema}-habitos-semana`);
    for (const width of [820, 540, 390, 320]) {
      await page.setViewportSize({ width, height: 760 });
      await foto(page, `${tema}-habitos-${width}`);
    }
    await expect(page.locator("#habitos")).not.toContainText(
      /internet|conexão|fila|login|sincroniz/i,
    );
  });
}

test("Hábitos · só teclado, movimento reduzido e foco no calendário", async ({ page }) => {
  const disco = await abrir(page);
  await page.context().setOffline(true);
  await expect(page.locator('aside a[href="#agenda"]')).toHaveCount(1);
  const tecla = (key: string) => page.keyboard.press(key);
  const avancar = async (alvo: Locator) => {
    for (let n = 0; n < 25; n++) {
      if (await alvo.evaluate((el) => el === document.activeElement)) return;
      await tecla("Tab");
    }
    await expect(alvo).toBeFocused();
  };
  await tecla("Tab");
  await tecla("Space");
  for (const area of ["Painel", "Tarefas", "Notas", "Projetos", "Agenda", "Hábitos"]) {
    await tecla("ArrowDown");
    await expect(link(page, area)).toBeFocused();
  }
  await tecla("Enter");
  await expect(page.locator("#habitos h1")).toBeFocused();
  await avancar(botao(page, "Criar hábito"));
  await tecla("Enter");
  await avancar(campoHabito(page));
  await page.keyboard.type("Alongar");
  await tecla("Enter");
  await expect(botao(page, "Alongar: editar")).toBeVisible();
  await expect(page.locator("#habitos h1")).toBeFocused();
  await avancar(diaAtual(page));
  await tecla("Space");
  await expect.poll(() => disco.gravacoes.length).toBe(2);
  await expect(diaAtual(page)).toHaveAttribute("aria-pressed", "true");
  await expect(diaAtual(page)).toBeFocused();
  await expect(page.locator(".habito-aceno")).toHaveCSS("animation-name", "none");
  await expect(page.locator(".habito-retorno")).toHaveCSS("animation-name", "none");
  await foto(page, "habitos-teclado");
  await tecla("Enter");
  await expect.poll(() => disco.gravacoes.length).toBe(3);
  await expect(diaAtual(page)).toHaveAttribute("aria-pressed", "false");
  const mes = page.getByRole("grid");
  await avancar(mes.locator('[tabindex="0"]'));
  await tecla("Home");
  await expect(mes.getByRole("gridcell", { name: /^1 de / })).toBeFocused();
  await tecla("ArrowDown");
  await expect(mes.getByRole("gridcell", { name: /^8 de / })).toBeFocused();
});

test("Hábitos · falha de gravação mantém o texto e desfaz a marca sem recibo", async ({ page }) => {
  const disco = await abrirHabitos(page);
  await botao(page, "Criar hábito").click();
  await campoHabito(page).fill("Ler");
  disco.falharNaProximaGravacao("no_meio");
  const janela = page.getByRole("dialog");
  await botao(janela, "Salvar").click();
  await expect(janela.getByRole("alert")).toBeVisible();
  await expect(campoHabito(page)).toHaveValue("Ler");
  await expect(janela).not.toContainText(/internet|conexão|fila|login|sincroniz/i);
  expect(disco.gravacoes).toHaveLength(0);
  await botao(janela, "Salvar").click();
  await expect(diaAtual(page)).toBeVisible();
  disco.falharNaProximaGravacao("no_meio");
  await diaAtual(page).click();
  await expect(page.getByRole("alert")).toContainText("Não foi possível salvar a marca");
  await expect(diaAtual(page)).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".habito-retorno")).toHaveCount(0);
  expect(disco.gravacoes).toHaveLength(1);
  await foto(page, "habitos-falha");
  await diaAtual(page).click();
  await expect.poll(() => disco.gravacoes.length).toBe(2);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await reabrirHabitos(page);
  await expect(diaAtual(page)).toHaveAttribute("aria-pressed", "true");
});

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
    await page.keyboard.press("Enter");
    await expect(botao(modal, "Cancelar")).toBeFocused();
    await expect(page.getByText("Curso de teste", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(empty).toBeFocused();
    await expect(page.locator("#estudos dialog")).toHaveCount(0);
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
    // O primeiro botão não pode mudar de ação enquanto a lista termina de chegar.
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
    const linked = page.locator(".projetos-itens");
    await expect(linked).toContainText("Itens ligados");
    await expect(linked.getByRole("heading", { name: /Cursos/ })).toBeVisible();
    await botao(linked, "Vincular").click();
    await expect(modal).toHaveAccessibleName("Vincular ao projeto");
    await modal.getByLabel("Tipo", { exact: true }).selectOption("curso");
    await expect(modal.getByLabel("Curso", { exact: true })).toBeVisible();
    await botao(modal, "Cancelar").click();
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
    await expect(blocks).toHaveCount(8);
    await expect(page.locator(".priorities")).toContainText("Seu dia");
    await expect(page.locator('[data-block="biblioteca"]')).toContainText("Leitura atual");
    await expect(page.locator('[data-block="notas"]')).toContainText("Andorinhas");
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
    await expect(blocks).toHaveCount(7);
    await page.reload();
    await link(page, "Painel").click();
    await expect(blocks.first()).toHaveAttribute("data-block", "agenda");
    await expect(blocks).toHaveCount(7);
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
      const tiles = page.locator(".overview-grid > [data-block]");
      await expect(tiles).toHaveCount(8);
      expect(
        await tiles.evaluateAll((items) =>
          items
            .filter((item) => item.getBoundingClientRect().bottom > innerHeight + 1)
            .map((item) => item.getAttribute("data-block")),
        ),
      ).toEqual([]);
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

