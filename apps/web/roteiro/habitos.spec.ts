/** Os cenários de MC14-01. Rodam iguais nas duas cascas; o que depende de uma delas diz qual. */
import type { Locator, Page } from "@playwright/test";
import { auditarPagina } from "../e2e/auditoria.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { type Casca, expect, test } from "./casca.ts";
import { semear } from "./habitos-dados.ts";

/** Uma quarta-feira: a semana tem dias passados e dias que não chegaram. */
const QUARTA = new Date("2026-03-18T15:00:00Z");

const secao = (page: Page, titulo: string) =>
  page.locator("section", { has: page.getByRole("heading", { name: titulo, exact: true }) });
const bloco = (page: Page) => secao(page, "Hábitos");
// A semana agora aparece ao lado do calendário e a meta no topo.
const rotina = (page: Page) => secao(page, "Esta semana");
const hojeDe = (nome: string) => new RegExp(`^${nome}, .*, hoje$`);
const dialogo = (page: Page, nome: string) => page.getByRole("dialog", { name: nome });
const desenho = (page: Page, nome: RegExp, qual: string) =>
  bloco(page).or(rotina(page)).getByRole("button", { name: nome }).locator(`svg.lucide-${qual}`);

/** O navegador perguntaria antes de sair ou recarregar. */
const sairAvisa = (page: Page) =>
  page.evaluate(() => {
    const saida = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(saida);
    return saida.defaultPrevented;
  });

async function criarPelaJanela(page: Page, nome: string, meta = "3") {
  const janela = dialogo(page, "Novo hábito");
  await janela.getByLabel("Nome do hábito").fill(nome);
  await janela.getByLabel("Quantas vezes").selectOption(meta);
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela).toHaveCount(0);
}

async function abrirComHabito(page: Page, app: Casca, nome = "Caminhar") {
  await app.abrir();
  await bloco(page).getByRole("button", { name: "Novo hábito" }).click();
  await criarPelaJanela(page, nome);
  await expect(bloco(page).getByRole("listitem").filter({ hasText: nome })).toBeVisible();
}

async function irParaATela(page: Page) {
  await page.getByRole("link", { name: "Ver hábitos" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Hábitos" })).toBeFocused();
  await expect(page).toHaveURL(/\/habitos$/);
}

test("criar no bloco, marcar e desfazer o dia de hoje, que fica depois de recarregar", async ({
  page,
  app,
}) => {
  await app.abrir();
  await expect(bloco(page).getByText("Nenhum hábito ainda.")).toBeVisible();
  await bloco(page).getByRole("button", { name: "Novo hábito" }).click();
  await criarPelaJanela(page, "Caminhar");

  const hoje = bloco(page).getByRole("button", { name: hojeDe("Caminhar") });
  // O cartão inteiro é o alvo de hoje, com pelo menos 44 px em cada direção.
  await expect(bloco(page).getByRole("list").getByRole("button")).toHaveCount(1);
  await expect(hoje).toHaveAttribute("aria-pressed", "false");
  const caixa = await hoje.boundingBox();
  expect(caixa?.width).toBeGreaterThanOrEqual(44);
  expect(caixa?.height).toBeGreaterThanOrEqual(44);
  expect(caixa).toEqual(await bloco(page).getByRole("listitem").boundingBox());

  await app.enviando(() => hoje.click());
  await expect(hoje).toHaveAttribute("aria-pressed", "true");
  // A marca tem forma própria, além da cor.
  await expect(desenho(page, hojeDe("Caminhar"), "check")).toBeVisible();

  await page.reload();
  await expect(hoje).toHaveAttribute("aria-pressed", "true");

  await app.enviando(() => hoje.click());
  await expect(hoje).toHaveAttribute("aria-pressed", "false");
  await expect(desenho(page, hojeDe("Caminhar"), "check")).toHaveCount(0);
});

test("a tela mostra a semana, o mês e a meta com o mesmo dado, e marca pelo teclado", async ({
  page,
  app,
}) => {
  await abrirComHabito(page, app);
  await irParaATela(page);
  await expect(page.getByRole("link", { name: "Hábitos", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );

  const hoje = rotina(page).getByRole("button", { name: hojeDe("Caminhar") });
  await expect(rotina(page)).toContainText("0 de 1 hábito hoje");
  await expect(rotina(page)).toContainText("Primeira semana");
  await hoje.focus();
  await app.enviando(() => page.keyboard.press("Space"));
  await expect(hoje).toHaveAttribute("aria-pressed", "true");
  await expect(hoje).toBeFocused();
  await expect(rotina(page)).toContainText("1 de 1 hábito hoje");
  await expect(page.getByRole("region", { name: "Meta semanal" })).toContainText("33%");
  await expect(page.getByRole("region", { name: "Meta semanal" })).toContainText(
    "1 de 3 registros",
  );

  const mes = page.getByRole("grid", { name: /^Registros por dia em / });
  const doDia = mes.getByRole("gridcell", { name: /: 1 registro, hoje$/ });
  await expect(doDia).toHaveAttribute("tabindex", "0");
  await expect(mes.locator('[tabindex="0"]')).toHaveCount(1);
  await doDia.focus();
  // Pelas setas anda um dia; End vai ao fim do mês e Home ao primeiro, mesmo quando ele é hoje.
  // A célula se acha pelo nome: no texto dela o número do dia e o de registros vêm colados.
  await page.keyboard.press("End");
  await expect(mes.locator("td[aria-label]").last()).toBeFocused();
  await page.keyboard.press("Home");
  await expect(mes.getByRole("gridcell", { name: /^1 de / })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowDown");
  await expect(mes.locator("td:focus")).toHaveAccessibleName(/^8 de /);

  await hoje.focus();
  await app.enviando(() => page.keyboard.press("Enter"));
  await expect(hoje).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("region", { name: "Meta semanal" })).toContainText(
    "0 de 3 registros",
  );
});

test("escolher os dias da semana, voltar a eles e trocar para vezes por semana", async ({
  page,
  app,
}) => {
  await app.abrir();
  await bloco(page).getByRole("button", { name: "Novo hábito" }).click();
  const novo = dialogo(page, "Novo hábito");
  await novo.getByLabel("Nome do hábito").fill("Caminhar");
  await novo.getByRole("radio", { name: "Dias da semana" }).check();
  await expect(novo.getByLabel("Quantas vezes")).toHaveCount(0);

  // Sem dia nenhum a janela não salva e diz o que falta.
  await novo.getByRole("button", { name: "Salvar" }).click();
  await expect(novo.getByRole("alert")).toHaveText("Escolha pelo menos um dia.");

  for (const dia of ["Segunda-feira", "Quarta-feira", "Sexta-feira"]) {
    await novo.getByRole("checkbox", { name: dia }).check();
  }
  await expect(novo.getByRole("alert")).toHaveCount(0);
  await app.enviando(() => novo.getByRole("button", { name: "Salvar" }).click());
  await expect(novo).toHaveCount(0);

  await irParaATela(page);
  await expect(rotina(page)).toContainText("Dias: segunda-feira, quarta-feira, sexta-feira");
  // O dia de fora se distingue pela forma, e a legenda diz o que ela quer dizer.
  await expect(rotina(page)).toContainText("Dia fora dos escolhidos.");

  await page.reload();
  await page.getByRole("button", { name: "Caminhar: editar" }).click();
  const janela = dialogo(page, "Editar hábito");
  await expect(janela.getByRole("radio", { name: "Dias da semana" })).toBeChecked();
  await expect(janela.getByRole("checkbox", { name: "Quarta-feira" })).toBeChecked();
  await expect(janela.getByRole("checkbox", { name: "Terça-feira" })).not.toBeChecked();

  await janela.getByRole("radio", { name: "Vezes por semana" }).check();
  await expect(janela.getByLabel("Quantas vezes")).toHaveValue("3");
  await app.enviando(() => janela.getByRole("button", { name: "Salvar" }).click());
  await expect(janela).toHaveCount(0);
  await expect(rotina(page)).toContainText("3 vezes por semana");
  await expect(rotina(page)).not.toContainText("Dia fora dos escolhidos.");
});

test("Editar hábito mantém Salvar inteiro em 320 × 740 e acessível na janela mínima", async ({
  page,
  app,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await abrirComHabito(page, app);
  await irParaATela(page);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.getByRole("button", { name: "Caminhar: editar" }).click();
  const editor = dialogo(page, "Editar hábito");
  await editor.getByRole("radio", { name: "Dias da semana" }).check();
  await editor.getByRole("checkbox", { name: "Segunda-feira" }).check();
  const save = editor.getByRole("button", { name: "Salvar" });
  // Antes do clique, que rolaria a janela automaticamente, confira o botão inteiro.
  const visible = () =>
    save.evaluate((button) => {
      const rect = button.getBoundingClientRect();
      return [rect.left + 16, rect.right - 16].every((x) =>
        [rect.top + 2, rect.bottom - 2].every((y) =>
          button.contains(document.elementFromPoint(x, y)),
        ),
      );
    });
  await page.evaluate(() => document.fonts.ready);
  await editor.evaluate((el) => el.scrollTo(0, 0));
  await expect.poll(visible).toBe(true);
  await page.setViewportSize({ width: 900, height: 600 });
  await save.scrollIntoViewIfNeeded();
  await expect.poll(visible).toBe(true);
  await app.enviando(() => save.click());
  await expect(editor).toHaveCount(0);
});

test("editar, pausar, retomar, arquivar e desarquivar", async ({ page, app }) => {
  await abrirComHabito(page, app);
  await irParaATela(page);
  const editar = () => page.getByRole("button", { name: /: editar$/ }).click();
  const janela = dialogo(page, "Editar hábito");

  await editar();
  await janela.getByLabel("Nome do hábito").fill("Caminhar no parque");
  await janela.getByLabel("Quantas vezes").selectOption("5");
  await janela.getByRole("radio", { name: "Passos" }).check();
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela).toHaveCount(0);
  await expect(rotina(page)).toContainText("Caminhar no parque");
  await expect(rotina(page)).toContainText("5 vezes por semana");
  await expect(rotina(page).locator("svg.lucide-footprints")).toBeVisible();

  await editar();
  await janela.getByRole("button", { name: "Pausar" }).click();
  await expect(janela).toHaveCount(0);
  await expect(rotina(page)).toContainText("Pausado");
  await expect(page.getByRole("region", { name: "Meta semanal" })).toContainText(
    "os hábitos estão pausados",
  );
  await expect(
    rotina(page).getByRole("button", { name: hojeDe("Caminhar no parque") }),
  ).toHaveCount(0);

  await editar();
  await janela.getByRole("button", { name: "Retomar" }).click();
  await expect(janela).toHaveCount(0);
  await expect(
    rotina(page).getByRole("button", { name: hojeDe("Caminhar no parque") }),
  ).toHaveCount(1);

  await editar();
  await janela.getByRole("button", { name: "Arquivar" }).click();
  await expect(janela).toHaveCount(0);
  await expect(secao(page, "Arquivados")).toContainText("Caminhar no parque");
  await expect(rotina(page)).toHaveCount(0);

  await page.getByRole("button", { name: "Desarquivar Caminhar no parque" }).click();
  await expect(rotina(page)).toContainText("Caminhar no parque");
  await expect(secao(page, "Arquivados")).toHaveCount(0);
});

test("a resposta que se perde não vira dois hábitos nem aviso falso", async ({
  page,
  app,
  casca,
}) => {
  await app.abrir();
  await bloco(page).getByRole("button", { name: "Novo hábito" }).click();
  const janela = dialogo(page, "Novo hábito");
  await janela.getByLabel("Nome do hábito").fill("Caminhar");
  await app.perderProximaResposta();
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela.getByRole("alert")).toBeVisible();
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela).toHaveCount(0);
  await expect(bloco(page).getByRole("list").getByRole("listitem")).toHaveCount(1);

  const hoje = bloco(page).getByRole("button", { name: hojeDe("Caminhar") });
  await app.perderProximaResposta();
  // Na casca web, é a releitura depois da falha que se espera.
  const releitura =
    casca === "next" ? page.waitForResponse("**/api/v1/consultas/rotinaDeHabitos") : null;
  await hoje.click();
  await releitura;
  await expect(hoje).toHaveAttribute("aria-pressed", "true");
  await expect(bloco(page).getByRole("alert")).toHaveCount(0);
});

test("voltar do navegador fecha a janela de hábito e devolve o foco a quem a abriu", async ({
  page,
  app,
}) => {
  await abrirComHabito(page, app);
  await irParaATela(page);
  for (const [quem, titulo] of [
    ["Caminhar: editar", "Editar hábito"],
    ["Novo hábito", "Novo hábito"],
  ] as const) {
    const acionador = page.getByRole("button", { name: quem, exact: true });
    await acionador.press("Enter");
    await expect(dialogo(page, titulo)).toBeVisible();
    await page.goBack();
    // O diálogo some da vista antes do evento close, e é nele que o foco termina de voltar.
    await expect(page.locator("dialog")).toHaveCount(0);
    await expect(page).toHaveURL(/\/habitos$/);
    await expect(acionador).toBeFocused();
  }
});

test("enquanto envia, voltar não fecha a janela, e depois não sobra volta vazia", async ({
  page,
  app,
}) => {
  await abrirComHabito(page, app);
  await irParaATela(page);
  await page.getByRole("button", { name: "Novo hábito", exact: true }).click();
  const janela = dialogo(page, "Novo hábito");
  await janela.getByLabel("Nome do hábito").fill("Ler");
  const soltar = await app.segurarEnvio();
  await janela.getByRole("button", { name: "Salvar" }).click();
  await page.goBack();
  await expect(janela).toBeVisible();
  await soltar();
  await expect(janela).toHaveCount(0);
  await expect(rotina(page).getByRole("row", { name: /Ler/ })).toBeVisible();

  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Hábitos" })).toHaveCount(0);
});

test("abrir outra janela antes de a anterior terminar de fechar mostra a nova", async ({
  page,
  app,
}) => {
  await abrirComHabito(page, app);
  await irParaATela(page);
  const novo = page.getByRole("button", { name: "Novo hábito", exact: true });
  await novo.click();
  await criarPelaJanela(page, "Ler");
  await expect(page.getByRole("button", { name: "Ler: editar" })).toBeVisible();
  // O clique cai na microtarefa seguinte à volta: depois do close() e antes do evento close.
  const clicarNaVolta = (rotulo: string) =>
    page.evaluate((rotulo) => {
      const alvo = [...document.querySelectorAll("button")].find(
        (botao) => (botao.getAttribute("aria-label") ?? botao.textContent?.trim()) === rotulo,
      );
      addEventListener("popstate", () => queueMicrotask(() => alvo?.click()), { once: true });
    }, rotulo);

  const editar = dialogo(page, "Editar hábito");
  await page.getByRole("button", { name: "Caminhar: editar" }).click();
  await clicarNaVolta("Ler: editar");
  await editar.getByRole("button", { name: "Cancelar" }).click();
  await expect(editar.getByLabel("Nome do hábito")).toHaveValue("Ler");
  await editar.getByRole("button", { name: "Cancelar" }).click();
  await expect(editar).toHaveCount(0);

  const janela = dialogo(page, "Novo hábito");
  await novo.click();
  await janela.getByLabel("Nome do hábito").fill("Rascunho");
  await clicarNaVolta("Novo hábito");
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await janela.getByRole("button", { name: "Descartar alterações" }).click();
  await expect(janela.getByLabel("Nome do hábito")).toHaveValue("");
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await expect(janela).toHaveCount(0);

  // Nenhuma entrada sobrou: voltar já sai da tela.
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Hábitos" })).toHaveCount(0);
});

test("passar de editar a criar antes de a janela fechar deixa uma janela só", async ({
  page,
  app,
}) => {
  await abrirComHabito(page, app);
  await irParaATela(page);
  await page.getByRole("button", { name: "Caminhar: editar" }).click();
  await page.evaluate(() => {
    const alvo = [...document.querySelectorAll("button")].find(
      (botao) => botao.textContent?.trim() === "Novo hábito",
    );
    addEventListener("popstate", () => queueMicrotask(() => alvo?.click()), { once: true });
  });
  await dialogo(page, "Editar hábito").getByRole("button", { name: "Cancelar" }).click();

  const janela = dialogo(page, "Novo hábito");
  await expect(janela).toBeVisible();
  // Conta também o diálogo fechado que sobrasse na árvore.
  await expect(page.locator("dialog")).toHaveCount(1);
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await expect(page.locator("dialog")).toHaveCount(0);
});

test("ao arquivar, o foco vai para o Desarquivar do mesmo hábito", async ({ page, app }) => {
  await abrirComHabito(page, app);
  await irParaATela(page);
  await page.getByRole("button", { name: "Caminhar: editar" }).press("Enter");
  await dialogo(page, "Editar hábito").getByRole("button", { name: "Arquivar" }).press("Enter");
  await expect(page.locator("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Desarquivar Caminhar" })).toBeFocused();
});

test("editar com mudança pergunta antes de descartar, por qualquer saída", async ({
  page,
  app,
}) => {
  await abrirComHabito(page, app);
  await irParaATela(page);
  await page.getByRole("button", { name: "Caminhar: editar" }).click();
  const editar = dialogo(page, "Editar hábito");
  const nome = editar.getByLabel("Nome do hábito");
  const pergunta = editar.getByRole("heading", { name: "Descartar alterações?" });
  const continuar = editar.getByRole("button", { name: "Continuar editando" });
  await nome.fill("Caminhar cedo");

  const saidas = [
    () => page.keyboard.press("Escape"),
    () => page.goBack(),
    () => editar.getByRole("button", { name: "Cancelar" }).click(),
    () => editar.getByRole("button", { name: "Fechar" }).click(),
    // Pausar e arquivar também fecham a janela, e levariam o texto junto.
    () => editar.getByRole("button", { name: "Pausar" }).click(),
  ];
  for (const sair of saidas) {
    await sair();
    await expect(pergunta).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(pergunta).toBeVisible();
    await expect(continuar).toBeFocused();
    await continuar.click();
    await expect(pergunta).toHaveCount(0);
    await expect(nome).toHaveValue("Caminhar cedo");
  }

  await editar.getByRole("button", { name: "Cancelar" }).click();
  await editar.getByRole("button", { name: "Descartar alterações" }).click();
  await expect(page.locator("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Caminhar: editar" })).toBeVisible();

  // Nada ficou no histórico: voltar já sai da tela.
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Hábitos" })).toHaveCount(0);
});

test("resposta perdida com desfazer no meio: vale o último pedido", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "memoria", "A perda é programada na porta em memória.");
  await abrirComHabito(page, app);
  const hoje = bloco(page).getByRole("button", { name: hojeDe("Caminhar") });
  const soltar = await app.segurarEnvio();
  await hoje.click();
  await hoje.click();
  await expect(hoje).toHaveAttribute("aria-pressed", "false");
  await soltar("sem_resposta");
  await expect
    .poll(() => page.evaluate(() => window.memoria.enviosPorNome.desmarcarDia ?? 0))
    .toBe(1);
  expect(await page.evaluate(() => window.memoria.enviosPorNome.marcarDia)).toBe(1);
  await expect(bloco(page).getByRole("alert")).toHaveCount(0);
  await page.reload();
  await expect(hoje).toHaveAttribute("aria-pressed", "false");
});

test("sem conexão, o desfazer fica na tela com o aviso e vai quando ela volta", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "memoria", "A perda é programada na porta em memória.");
  await abrirComHabito(page, app);
  const hoje = bloco(page).getByRole("button", { name: hojeDe("Caminhar") });
  const soltar = await app.segurarEnvio();
  await hoje.click();
  await hoje.click();
  // Perdem-se a resposta e a releitura.
  await page.evaluate(() => {
    window.memoria.derrubarConsultas = true;
  });
  await soltar("sem_resposta");
  const aviso = bloco(page).getByText("Não foi possível desmarcar.", { exact: false });
  await expect(aviso).toBeVisible();
  await expect(hoje).toHaveAttribute("aria-pressed", "false");
  expect(await sairAvisa(page)).toBe(true);

  await page.evaluate(() => {
    window.memoria.derrubarConsultas = false;
    window.dispatchEvent(new Event("online"));
  });
  await expect
    .poll(() => page.evaluate(() => window.memoria.enviosPorNome.desmarcarDia ?? 0))
    .toBe(1);
  await expect(aviso).toHaveCount(0);
  expect(await sairAvisa(page)).toBe(false);
  expect(await page.evaluate(() => window.memoria.enviosPorNome.marcarDia)).toBe(1);
  await page.reload();
  await expect(hoje).toHaveAttribute("aria-pressed", "false");
});

test("o desfazer que não chega segue avisando na saída até o serviço confirmar", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "memoria", "A perda é programada na porta em memória.");
  await abrirComHabito(page, app);
  const hoje = bloco(page).getByRole("button", { name: hojeDe("Caminhar") });
  await app.enviando(() => hoje.click());
  await expect(hoje).toHaveAttribute("aria-pressed", "true");

  // A marca está confirmada e só o envio do desfazer se perde.
  const soltar = await app.segurarEnvio();
  await hoje.click();
  await soltar("sem_chegar");
  await expect(bloco(page).getByRole("alert")).toContainText("Não foi possível desmarcar.");
  await expect(hoje).toHaveAttribute("aria-pressed", "true");
  expect(await sairAvisa(page)).toBe(true);

  await app.enviando(() => hoje.click());
  await expect(hoje).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => sairAvisa(page)).toBe(false);
  await expect(bloco(page).getByRole("alert")).toHaveCount(0);
});

test("o que não chegou e foi desfeito não sai de novo", async ({ page, app, casca }) => {
  test.skip(casca !== "memoria", "A perda é programada na porta em memória.");
  await abrirComHabito(page, app);
  const hoje = bloco(page).getByRole("button", { name: hojeDe("Caminhar") });
  const soltar = await app.segurarEnvio();
  await hoje.click();
  await hoje.click();
  expect(await sairAvisa(page)).toBe(true);
  await soltar("sem_chegar");
  // O serviço já mostra o último pedido: basta conferir.
  await expect.poll(() => sairAvisa(page)).toBe(false);
  await expect(hoje).toHaveAttribute("aria-pressed", "false");
  await expect(bloco(page).getByRole("alert")).toHaveCount(0);
  expect(await page.evaluate(() => window.memoria.enviosPorNome)).toMatchObject({ marcarDia: 1 });
  expect(await page.evaluate(() => window.memoria.enviosPorNome.desmarcarDia)).toBeUndefined();
  await page.reload();
  await expect(hoje).toHaveAttribute("aria-pressed", "false");
});

test("o aviso de um dia só sai com a confirmação do pedido daquele dia", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "memoria", "O dia é fixado no relógio da porta em memória.");
  await page.clock.setFixedTime(QUARTA);
  await abrirComHabito(page, app);
  await irParaATela(page);
  const quarta = rotina(page).getByRole("button", { name: /^Caminhar, quarta-feira, 18/ });
  const segunda = rotina(page).getByRole("button", { name: /^Caminhar, segunda-feira, 16/ });
  const aviso = page.getByText("Não foi possível marcar.", { exact: false });

  const perder = await app.segurarEnvio();
  await quarta.click();
  await perder("sem_chegar");
  await expect(aviso).toBeVisible();

  await app.enviando(() => segunda.click());
  await expect(segunda).toHaveAttribute("aria-pressed", "true");
  await expect(aviso).toBeVisible();

  const soltar = await app.segurarEnvio();
  await quarta.click();
  await expect(quarta).toHaveAttribute("aria-pressed", "true");
  await expect(aviso).toBeVisible();
  await soltar();
  await expect(aviso).toHaveCount(0);
  await expect(quarta).toHaveAttribute("aria-pressed", "true");
});

const pendencias = (page: Page) => page.getByRole("list", { name: "Marcas sem confirmação" });

/** Perde o envio de uma marca e arquiva o hábito pela janela de editar. */
async function arquivarComMarcaPerdida(page: Page, app: Casca, dia: Locator) {
  const soltar = await app.segurarEnvio();
  await dia.click();
  await soltar("sem_chegar");
  await expect(page.getByRole("alert")).toContainText("Não foi possível marcar.");
  await page.getByRole("button", { name: "Caminhar: editar" }).click();
  const janela = dialogo(page, "Editar hábito");
  await janela.getByRole("button", { name: "Arquivar" }).click();
  await expect(janela).toHaveCount(0);
}

test("arquivado no dia da marca pendente, a tela diz e só deixa descartar", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "memoria", "A perda é programada na porta em memória.");
  await abrirComHabito(page, app);
  await irParaATela(page);
  await arquivarComMarcaPerdida(
    page,
    app,
    rotina(page).getByRole("button", { name: hojeDe("Caminhar") }),
  );

  const lista = pendencias(page);
  await expect(lista).toContainText("Caminhar está arquivado, e a marca de");
  // O serviço não marca o dia em que o hábito parou.
  await expect(lista.getByRole("button", { name: "Tentar de novo" })).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(await sairAvisa(page)).toBe(true);

  await lista.getByRole("button", { name: "Descartar a marca" }).click();
  await lista.getByRole("button", { name: "Voltar" }).click();
  expect(await sairAvisa(page)).toBe(true);
  await lista.getByRole("button", { name: "Descartar a marca" }).click();
  await lista.getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(lista).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name: "Hábitos" })).toBeFocused();
  expect(await sairAvisa(page)).toBe(false);
});

test("arquivado depois do dia da marca pendente, dá para tentar de novo", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "memoria", "O dia é fixado no relógio da porta em memória.");
  await page.clock.setFixedTime(QUARTA);
  await abrirComHabito(page, app);
  await irParaATela(page);
  const segunda = /^Caminhar, segunda-feira, 16/;
  await arquivarComMarcaPerdida(page, app, rotina(page).getByRole("button", { name: segunda }));

  const lista = pendencias(page);
  await expect(lista).toContainText("segunda-feira, 16 de março");
  await lista.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(lista).toHaveCount(0);
  expect(await sairAvisa(page)).toBe(false);
  await page.getByRole("button", { name: "Desarquivar Caminhar" }).click();
  await expect(rotina(page).getByRole("button", { name: segunda })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("a marca pendente continua depois de trocar de tela, e o aviso ao sair também", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "memoria", "A perda é programada na porta em memória.");
  await abrirComHabito(page, app);
  await irParaATela(page);
  const soltar = await app.segurarEnvio();
  await rotina(page)
    .getByRole("button", { name: hojeDe("Caminhar") })
    .click();
  await soltar("sem_chegar");
  await expect(page.getByRole("alert")).toContainText("Não foi possível marcar.");

  await page.getByRole("link", { name: "Painel", exact: true }).click();
  await expect(bloco(page).getByRole("alert")).toContainText("Não foi possível marcar.");
  expect(await sairAvisa(page)).toBe(true);
  // Em uma tela sem hábitos, a pendência continua guardada.
  await page.getByRole("link", { name: "Tarefas" }).first().click();
  expect(await sairAvisa(page)).toBe(true);

  await page.getByRole("link", { name: "Painel", exact: true }).click();
  const hoje = bloco(page).getByRole("button", { name: hojeDe("Caminhar") });
  await app.enviando(() => hoje.click());
  await expect(hoje).toHaveAttribute("aria-pressed", "true");
  // No Painel, outros blocos mantêm regiões de aviso vazias: a conta é a do bloco.
  await expect(bloco(page).getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Marcas sem confirmação" })).toHaveCount(0);
  expect(await sairAvisa(page)).toBe(false);
});

test("o envio que não chega volta ao que o serviço tem, e diz", async ({ page, app }) => {
  await abrirComHabito(page, app);
  const hoje = bloco(page).getByRole("button", { name: hojeDe("Caminhar") });
  const soltar = await app.segurarEnvio();
  await hoje.click();
  await expect(hoje).toHaveAttribute("aria-pressed", "true");
  await soltar("sem_chegar");
  await expect(bloco(page).getByRole("alert")).toContainText("Não foi possível marcar.");
  await expect(hoje).toHaveAttribute("aria-pressed", "false");
});

test("dia passado marca na tela e não no Painel; dia futuro não marca", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "memoria", "O dia é fixado no relógio da porta em memória.");
  await page.clock.setFixedTime(QUARTA);
  await app.abrir();
  await semear(page);
  // Segunda e terça aparecem no bloco, mas não são botões.
  await expect(bloco(page).getByRole("button", { name: /segunda-feira, 16/ })).toHaveCount(0);
  await irParaATela(page);

  const segunda = rotina(page).getByRole("button", { name: /^Meditar, segunda-feira, 16/ });
  await expect(segunda.locator("svg.lucide-minus")).toBeVisible();
  await app.enviando(() => segunda.click());
  await expect(segunda).toHaveAttribute("aria-pressed", "true");
  await expect(segunda.locator("svg.lucide-check")).toBeVisible();
  await expect(rotina(page).getByRole("button", { name: /quinta-feira, 19/ })).toHaveCount(0);
  await expect(rotina(page)).toContainText("Meditar, quinta-feira, 19 de março: ainda não chegou");
  // Duas semanas cumpridas antes desta.
  await expect(rotina(page).getByRole("row", { name: /Caminhar/ })).toContainText("2 semanas");
});

test("o mês que vira com a tela aberta leva a parada de Tab para o dia de hoje", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "memoria", "O dia é fixado no relógio da porta em memória.");
  await page.clock.setFixedTime(new Date("2026-08-31T15:00:00Z"));
  await abrirComHabito(page, app);
  await irParaATela(page);
  const celulas = (mes: string) => secao(page, mes).locator("td[tabindex='0']");
  await celulas("Agosto de 2026").focus();
  await page.keyboard.press("End");
  await expect(celulas("Agosto de 2026")).toContainText("31 de agosto");

  // O dia vira e a leitura seguinte, pedida ao marcar, traz setembro com o mês ainda montado.
  await page.clock.setFixedTime(new Date("2026-09-01T15:00:00Z"));
  await rotina(page)
    .getByRole("button", { name: /segunda-feira, 31/ })
    .click();

  await expect(celulas("Setembro de 2026")).toHaveCount(1);
  await expect(celulas("Setembro de 2026")).toHaveAttribute("aria-current", "date");
});

test("a leitura que falha diz e tenta de novo", async ({ page, app, casca }) => {
  test.skip(casca !== "memoria", "A queda das consultas é programada na porta em memória.");
  await app.abrir();
  await page.evaluate(() => sessionStorage.setItem("derrubar", "sim"));
  await page.goto("/habitos");
  await expect(page.getByText("Não foi possível carregar os hábitos.")).toBeVisible();
  await page.evaluate(() => {
    window.memoria.derrubarConsultas = false;
  });
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByText("Nenhum hábito ainda")).toBeVisible();
});

/** Abre com o relógio e o tema fixos e devolve quem captura e audita cada estado. */
async function abrirParaAuditar(page: Page, app: Casca, tema: "light" | "dark") {
  await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
  await page.clock.setFixedTime(QUARTA);
  await app.abrir();
  await bloco(page).getByRole("button", { name: "Novo hábito" }).waitFor();
  return async (nome: string, seletor = "main") => {
    await page.evaluate(() => document.fonts.ready);
    const anterior = page.viewportSize();
    if (process.env.CAPTURAS === "1") {
      for (const largura of [1440, 768, 320]) {
        await page.setViewportSize({ width: largura, height: 900 });
        await capturarParaAprovacao(
          page,
          {
            ticket: "MC14-01",
            titulo: "Hábitos",
            tela: "habitos",
            estado: nome,
            tema: tema === "dark" ? "grafite" : "claro",
            largura,
          },
          { fullPage: true },
        );
      }
      if (anterior) await page.setViewportSize(anterior);
    }
    expect(await auditarPagina(page, seletor), nome).toEqual([]);
  };
}

/** Tudo pelo teclado: depois de um clique, o motor não desenha o anel de foco que se mede. */
const teclar = (onde: Page | Locator, papel: "button" | "link", nome: string) =>
  onde.getByRole(papel, { name: nome, exact: true }).press("Enter");

// Dois cenários por tema: telas e janelas juntas não cabem no prazo do Safari.
for (const tema of ["light", "dark"] as const) {
  test(`telas de hábitos passam na auditoria, com capturas (${tema})`, async ({
    page,
    app,
    casca,
  }) => {
    test.skip(casca !== "memoria", "As capturas usam somente dados sintéticos em memória.");
    const conferir = await abrirParaAuditar(page, app, tema);
    await conferir("painel-vazio");
    await teclar(page, "link", "Hábitos");
    await page.getByText("Nenhum hábito ainda").waitFor();
    await conferir("habitos-vazio");

    await teclar(page, "link", "Painel");
    await semear(page);
    await bloco(page).getByRole("listitem").filter({ hasText: "Caminhar" }).waitFor();
    await conferir("painel");
    await teclar(page, "link", "Ver hábitos");
    await rotina(page).waitFor();
    await conferir("habitos");
  });

  test(`janelas de hábitos passam na auditoria, com capturas (${tema})`, async ({
    page,
    app,
    casca,
  }) => {
    test.skip(casca !== "memoria", "As capturas usam somente dados sintéticos em memória.");
    const conferir = await abrirParaAuditar(page, app, tema);
    await semear(page);
    await bloco(page).getByRole("listitem").filter({ hasText: "Caminhar" }).waitFor();
    await teclar(page, "link", "Ver hábitos");
    await rotina(page).waitFor();

    const novo = dialogo(page, "Novo hábito");
    const editar = dialogo(page, "Editar hábito");
    await teclar(page, "button", "Novo hábito");
    await conferir("novo-habito", "dialog[open]");
    await novo.getByLabel("Nome do hábito").press("Enter");
    await conferir("novo-habito-erro", "dialog[open]");
    await teclar(novo, "button", "Cancelar");
    // A janela sai depois da volta no histórico: o próximo botão só vale quando ela já foi.
    await expect(novo).toHaveCount(0);

    await teclar(page, "button", "Caminhar: editar");
    await conferir("editar-habito", "dialog[open]");
    await teclar(editar, "button", "Pausar");
    await expect(editar).toHaveCount(0);
    await teclar(page, "button", "Meditar: editar");
    await teclar(editar, "button", "Arquivar");
    await expect(editar).toHaveCount(0);
    await secao(page, "Arquivados").waitFor();
    await conferir("habitos-pausado-e-arquivado");

    for (const largura of [1100, 420]) {
      await page.setViewportSize({ width: largura, height: 900 });
      await conferir(`habitos-${largura}`);
      // Nada alarga a página: a semana rola dentro do próprio bloco.
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        largura,
      );
    }
  });
}
