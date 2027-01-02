// capturas: mc30-01ms104areas --project=memoria --project=safari --data-de-hoje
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
  await page.goto(`${origem}/index.html${disponivel ? "" : "?sem-agenda"}`);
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
    "Biblioteca",
    "Finanças",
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
  test(`${tema} · criar, mover por teclado e editar`, async ({ page }) => {
    await abrir(page, tema);
    const slot = page.getByRole("button", { name: /Criar evento às 08:00/ }).first();
    await slot.focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("button", { name: /Criar evento às 08:30/ }).first()).toBeFocused();
    await page.keyboard.press("Enter");
    const novo = dialogo(page, "Novo evento");
    await campo(novo, "Título").fill("Cerâmica");
    await botao(novo, "Mais opções").click();
    await campo(novo, "Categoria").selectOption("study");
    await botao(novo, "Salvar compromisso").click();
    const evento = compromisso(page, "Cerâmica");
    await expect(evento).toHaveAccessibleName(/08:30.*Estudos/);
    await evento.focus();
    await page.keyboard.press("Space");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Space");
    const mover = dialogo(page, "Mover evento");
    await expect(campo(mover, "Horário")).toHaveValue("08:45");
    await botao(mover, "Mover compromisso").click();
    await expect(evento).toHaveAccessibleName(/08:45.*Estudos/);
    await evento.press("Enter");
    const editar = dialogo(page, "Editar evento");
    await campo(editar, "Título").fill("Esmaltação");
    await botao(editar, "Salvar compromisso").click();
    await expect(compromisso(page, "Esmaltação")).toHaveAccessibleName(/08:45.*Estudos/);
  });
  test(`${tema} · a saída respeita a edição depois de abrir Notas e após recusa de gravação`, async ({
    page,
  }) => {
    await abrir(page, tema);
    await link(page, "Notas").click();
    await expect(
      page.locator(".notas-cartao").filter({ hasText: "Roteiro" }).first(),
    ).toBeVisible();
    await link(page, "Agenda").click();
    await botao(page, "Novo evento").click();
    const novo = dialogo(page, "Novo evento");
    const titulo = campo(novo, "Título");
    await titulo.fill("Visita à gráfica");
    await foto(page, `${tema}-evento`);
    expect(await saida(page)).toBe(false);
    await expect(botao(novo, "Continuar editando")).toBeFocused();
    await foto(page, `${tema}-rascunho`);
    await botao(novo, "Continuar editando").click();
    await expect(titulo).toHaveValue("Visita à gráfica");
    await expect(titulo).toBeFocused();
    await page.evaluate(() => window.dispatchEvent(new Event("recusar-gravacao")));
    await botao(novo, "Salvar compromisso").click();
    await expect(novo.getByRole("alert")).toContainText("Não foi salvo");
    await expect(titulo).toHaveValue("Visita à gráfica");
    expect(await saida(page)).toBe(false);
    await botao(novo, "Continuar editando").click();
    await page.evaluate(() => window.dispatchEvent(new Event("sem-confirmacao")));
    await botao(novo, "Salvar compromisso").click();
    await expect(novo.getByRole("alert")).toContainText("A gravação não foi confirmada");
    expect(await saida(page)).toBe(false);
    await expect(titulo).toHaveValue("Visita à gráfica");
    await botao(novo, "Tentar de novo").click();
    await expect(compromisso(page, "Visita à gráfica")).toHaveCount(1);
    expect(await saida(page)).toBe(true);
    await compromisso(page, "Aquarela").click();
    const editar = dialogo(page, "Editar evento");
    await campo(editar, "Título").fill("Rascunho");
    expect(await saida(page)).toBe(false);
    await botao(editar, "Descartar").click();
    await expect(editar).toBeHidden();
    await expect(compromisso(page, "Aquarela")).toHaveCount(1);
    expect(await saida(page)).toBe(true);
  });
  test(`${tema} · série, exceção de um dia e mudança de todos`, async ({ page }) => {
    await abrir(page, tema);
    await botao(page, "Novo evento").click();
    const novo = dialogo(page, "Novo evento");
    await campo(novo, "Título").fill("Leitura");
    await botao(novo, "Mais opções").click();
    await campo(novo, "Repetição").selectOption("daily");
    await campo(novo, "Horário").fill("14:00");
    await botao(novo, "Salvar compromisso").click();
    const serie = compromisso(page, "Leitura");
    await expect(serie).toHaveCount(5);
    const editar = dialogo(page, "Editar evento");
    await serie.nth(1).click();
    await campo(editar, "Título").fill("Ensaio");
    await botao(editar, "Salvar compromisso").click();
    await expect(editar.getByRole("radio", { name: "Só este dia" })).toBeChecked();
    await botao(editar, "Confirmar alteração").click();
    await expect(serie).toHaveCount(4);
    await expect(compromisso(page, "Ensaio")).toHaveCount(1);
    await serie.first().click();
    await campo(editar, "Título").fill("Contos");
    await botao(editar, "Salvar compromisso").click();
    const escolha = editar.getByRole("radio", { name: "Só este dia" });
    await expect(escolha).toBeFocused();
    await escolha.press("ArrowRight");
    await expect(editar.getByRole("radio", { name: "Todos", exact: true })).toBeChecked();
    await expect(editar.getByText(/A alteração de um dia será perdida/)).toBeInViewport({
      ratio: 1,
    });
    await foto(page, `${tema}-serie`);
    await botao(editar, "Confirmar alteração").click();
    await expect(compromisso(page, "Contos")).toHaveCount(5);
    await expect(compromisso(page, "Ensaio")).toHaveCount(0);
    await compromisso(page, "Contos").last().click();
    await botao(editar, "Excluir").click();
    await expect(editar.getByRole("radio", { name: "Só este dia" })).toBeChecked();
    await botao(editar, "Excluir compromisso").click();
    await expect(compromisso(page, "Contos")).toHaveCount(4);
    await botao(page, "Desfazer").click();
    await expect(compromisso(page, "Contos")).toHaveCount(5);
  });
  test(`${tema} · restaurar, cancelar e esvaziar`, async ({ page }) => {
    await abrir(page, tema);
    const editar = dialogo(page, "Editar evento");
    async function excluir() {
      await compromisso(page, "Revisão").click();
      await botao(editar, "Excluir").click();
      await botao(editar, "Excluir compromisso").click();
      await expect(compromisso(page, "Revisão")).toHaveCount(0);
      await botao(page, "Excluídas").click();
      await expect(botao(page, "Restaurar Revisão")).toBeVisible();
    }
    await excluir();
    await botao(page, "Restaurar Revisão").click();
    await expect(page.getByText("Nenhum evento excluído.")).toBeVisible();
    await botao(page, "Voltar à agenda").click();
    await expect(compromisso(page, "Revisão")).toBeVisible();
    await excluir();
    const confirmar = dialogo(page, "Esvaziar Excluídas?");
    await botao(page, "Esvaziar").click();
    await expect(botao(confirmar, "Cancelar")).toBeFocused();
    await expect(confirmar).toContainText("Isso não tem volta.");
    await foto(page, `${tema}-excluidas`);
    await page.keyboard.press("Escape");
    await expect(botao(page, "Restaurar Revisão")).toBeVisible();
    await botao(page, "Esvaziar").click();
    await botao(confirmar, "Esvaziar").click();
    await expect(page.getByText("Nenhum evento excluído.")).toBeVisible();
    await botao(page, "Voltar à agenda").click();
    await expect(compromisso(page, "Feira")).toBeVisible();
    await expect(compromisso(page, "Revisão")).toHaveCount(0);
  });
  test(`${tema} · reserva pelo detalhe, proteção de saída e caminho da volta`, async ({ page }) => {
    await abrir(page, tema);
    await link(page, "Tarefas").click();
    await abrirTarefa(page);
    await botao(page, "Reservar tempo").click();
    const reserva = dialogo(page, "Reservar tempo");
    const hora = campo(reserva, "Horário");
    await hora.fill("12:00");
    await campo(reserva, "Duração").selectOption("60");
    await foto(page, `${tema}-reserva`);
    expect(await saida(page)).toBe(false);
    await botao(reserva, "Continuar editando").click();
    await expect(hora).toHaveValue("12:00");
    await page.evaluate(() => window.dispatchEvent(new Event("sem-confirmacao")));
    await botao(reserva, "Reservar horário").click();
    await expect(reserva.getByRole("status")).toContainText("A gravação não foi confirmada");
    expect(await saida(page)).toBe(false);
    await expect(hora).toHaveValue("12:00");
    await botao(reserva, "Confirmar novamente").click();
    await expect(page.getByText("Horário reservado.")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await link(page, "Agenda").click();
    const bloco = compromisso(page, tarefa);
    await expect(bloco).toHaveAccessibleName(/12:00.*Reserva de tempo/);
    await bloco.click();
    const editar = dialogo(page, "Editar reserva");
    await campo(editar, "Horário").fill("11:45");
    await botao(editar, "Salvar compromisso").click();
    await expect(bloco).toHaveAccessibleName(/11:45.*Reserva de tempo/);
    await bloco.press("Enter");
    await expect(botao(editar, "Abrir tarefa")).toBeVisible();
    await foto(page, `${tema}-abrir-tarefa`);
    await botao(editar, "Abrir tarefa").click();
    await expect(page.getByRole("dialog").getByRole("textbox", { name: /Título/ })).toHaveValue(
      tarefa,
    );
    await page.keyboard.press("Escape");
    await expect(bloco).toBeFocused();
  });
}

