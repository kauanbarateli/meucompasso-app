// capturas: mc30-01ms85bcontexto --project=memoria --project=safari --data-de-hoje
/** A entrada de produção de Tarefas, Notas e Ajustes. Só o disco e o transporte são de teste. */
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
      type: string;
      caminho?: string;
      action: string;
      revisao: string;
      mudancas: Parameters<typeof disco.porta.gravar>[1];
    }) => {
      const contract = "ponte-mac/v1";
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
    const comTitulo = `---\ntitulo: "Paleta: estudo"\n---\n\n${tabela}`;
    pasta.porFora.escrever("Ateliê/Paleta- estudo.md", comTitulo);
    await abrir(page, tema, pasta);
    await link(page, "Notas").click();
    await cartao(page, "Paleta: estudo").click();
    await expect(page.locator(".nota-leitura pre")).toContainText("Azul e amarelo");
    await expect(texto(page)).toHaveCount(0);
    await expect(botao(page, "Abrir em outro app")).toBeEnabled();
    await foto(page, `${tema}-leitura`);
    await botao(page, "Abrir em outro app").click();
    await expect.poll(() => pasta.abertos).toEqual(["Ateliê/Paleta- estudo.md"]);
    await botao(page, "Mostrar no Finder").click();
    await expect.poll(pasta.mostradas).toBe(1);
    expect(pasta.texto("Ateliê/Paleta- estudo.md")).toBe(comTitulo);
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
  pasta.porFora.escrever("Diário.md", longa + "\n\nFim do diário.");
  await avisarMudanca(page);
  await expect(texto(page)).toContainText("Fim do diário.");
  expect(await painel.evaluate((el) => el.scrollTop)).toBe(antes);
});
