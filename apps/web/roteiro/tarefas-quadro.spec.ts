import type { Page, TestInfo } from "@playwright/test";
import { capturarParaAprovacao } from "./capturas.ts";
import { type Casca, expect, test } from "./casca.ts";

test.beforeEach(async ({ page }) => {
  if (process.env.CAPTURAS === "1") await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
});

const coluna = (page: Page, nome: string) => page.getByRole("region", { name: nome, exact: true });
const alca = (page: Page, titulo: string) =>
  page.getByRole("button", { name: `Mover ${titulo}`, exact: true });

async function abrirQuadro(page: Page, app: Casca, titulo: string) {
  await app.abrir();
  await app.tarefaDeOntem(titulo);
  await page.locator('nav a[href="/tarefas"]').first().click();
  await page.getByRole("button", { name: "Quadro", exact: true }).click();
  await expect(alca(page, titulo)).toBeVisible();
}

test("o teclado move o cartão, devolve o foco e atualiza Lista e Painel", async ({ page, app }) => {
  const titulo = "Enviar proposta sintética";
  await abrirQuadro(page, app, titulo);
  await alca(page, titulo).focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await expect(
    page.getByRole("status").filter({ hasText: /A fazer.*Em andamento.*posição 1/i }),
  ).toBeVisible();
  await page.keyboard.press("Space");
  const emAndamento = coluna(page, "Em andamento");
  await expect(emAndamento.getByRole("button", { name: titulo, exact: true })).toBeVisible();
  await expect(alca(page, titulo)).toBeFocused();
  await emAndamento.getByRole("button", { name: "Concluir", exact: true }).click();
  await expect(
    coluna(page, "Concluídas").getByRole("button", { name: titulo, exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Lista", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: `Reabrir ${titulo}` })).toBeChecked();
  await expect(page.getByRole("progressbar", { name: "1 de 1 concluídas" })).toBeVisible();
  await page.locator('nav a[href="/"]').first().click();
  await expect(page.getByRole("progressbar", { name: "1 de 1 concluídas" })).toBeVisible();
});

test("Desfazer devolve à coluna de origem o cartão concluído pelo teclado", async ({
  page,
  app,
}) => {
  const titulo = "Preparar o próximo encontro";
  await abrirQuadro(page, app, titulo);
  const mover = alca(page, titulo);
  await mover.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await expect(
    coluna(page, "Concluídas").getByRole("button", { name: titulo, exact: true }),
  ).toBeVisible();
  const desfazer = page.getByRole("button", { name: "Desfazer", exact: true });
  await expect(desfazer).toBeVisible();
  await desfazer.press("Enter");
  await expect(
    coluna(page, "A fazer").getByRole("button", { name: titulo, exact: true }),
  ).toBeVisible();
  await expect(desfazer).toBeHidden();
});

test("o ponteiro indica a coluna vazia e consegue soltar o cartão", async ({ page, app }) => {
  const titulo = "Cartão movido pelo ponteiro";
  await abrirQuadro(page, app, titulo);
  const destino = coluna(page, "Em andamento");
  const origem = await alca(page, titulo).boundingBox();
  const alvo = await destino.boundingBox();
  if (!origem || !alvo) throw new Error("Faltam as caixas da alça e do destino.");
  await page.mouse.move(origem.x + origem.width / 2, origem.y + origem.height / 2);
  await page.mouse.down();
  await page.mouse.move(alvo.x + alvo.width / 2, alvo.y + 75, { steps: 10 });
  await expect(destino.getByText("Soltar aqui", { exact: true })).toBeVisible();
  await page.mouse.up();
  await expect(destino.getByRole("button", { name: titulo, exact: true })).toBeVisible();
});

test("falha ao gravar devolve o cartão e a tentativa conclui o movimento", async ({
  page,
  app,
}) => {
  const titulo = "Cartão com falha de rede";
  await abrirQuadro(page, app, titulo);
  const soltar = await app.segurarEnvio();
  await coluna(page, "A fazer").getByRole("button", { name: "Iniciar", exact: true }).click();
  await expect(
    coluna(page, "Em andamento").getByRole("button", { name: titulo, exact: true }),
  ).toBeVisible();
  await soltar("sem_chegar");
  const falha = page.getByRole("alert").filter({ hasText: "Não foi possível mover" });
  await expect(falha).toBeVisible();
  await expect(
    coluna(page, "A fazer").getByRole("button", { name: titulo, exact: true }),
  ).toBeVisible();
  await falha.getByRole("button", { name: "Tentar de novo", exact: true }).click();
  await expect(
    coluna(page, "Em andamento").getByRole("button", { name: titulo, exact: true }),
  ).toBeVisible();
  await expect(falha).toBeHidden();
});

test("a visão e o filtro se mantêm no endereço e Escape devolve o cartão", async ({
  page,
  app,
}) => {
  const titulo = "Tarefa com visualização no endereço";
  await abrirQuadro(page, app, titulo);
  await page.getByLabel("Situação", { exact: true }).selectOption("open");
  // A troca de filtro monta o Quadro de novo um instante depois, e o foco dado antes se perde.
  // Recarregado, o filtro vem do endereço e o Quadro monta uma vez só.
  await page.reload();
  await expect(page.getByLabel("Situação", { exact: true })).toHaveValue("open");
  await expect(alca(page, titulo)).toBeVisible();
  // Cada passo conferido: sem o cartão na mão, o Escape não teria o que devolver.
  await alca(page, titulo).focus();
  await expect(alca(page, titulo)).toBeFocused();
  await page.keyboard.press("Space");
  await expect(alca(page, titulo)).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("ArrowRight");
  await expect(coluna(page, "Em andamento").getByText("Soltar aqui")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(alca(page, titulo)).toHaveAttribute("aria-pressed", "false");
  await expect(
    coluna(page, "A fazer").getByRole("button", { name: titulo, exact: true }),
  ).toBeVisible();
  await expect(alca(page, titulo)).toBeFocused();
  await page.getByRole("button", { name: "Lista", exact: true }).click();
  await expect(page.getByLabel("Situação", { exact: true })).toHaveValue("open");
  await page.getByRole("button", { name: "Quadro", exact: true }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: "Quadro", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByLabel("Situação", { exact: true })).toHaveValue("open");
});

test("dois movimentos seguidos do mesmo cartão gravam o último", async ({ page, app }) => {
  const titulo = "Cartão movido duas vezes";
  await abrirQuadro(page, app, titulo);
  const liberar = await app.segurarEnvio();
  await coluna(page, "A fazer").getByRole("button", { name: "Iniciar", exact: true }).click();
  await coluna(page, "Em andamento").getByRole("button", { name: "Concluir", exact: true }).click();
  await expect(
    coluna(page, "Concluídas").getByRole("button", { name: titulo, exact: true }),
  ).toBeVisible();
  await liberar();
  await expect(
    page.getByRole("status").filter({ hasText: "Cartão movido para Concluídas." }),
  ).toHaveCount(1);
  await page.reload();
  await expect(
    coluna(page, "Concluídas").getByRole("button", { name: titulo, exact: true }),
  ).toBeVisible();
});

test("um filtro novo lê enquanto o filtro anterior ainda está no ar", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A sonda programa a resposta da consulta HTTP.");
  const titulo = "Tarefa ainda a fazer";
  await abrirQuadro(page, app, titulo);
  let liberar = () => {};
  const aguarde = new Promise<void>((pronto) => {
    liberar = pronto;
  });
  await page.route(
    "**/api/v1/consultas/listaDeTarefas?status=done",
    async (rota) => {
      await aguarde;
      await rota.continue();
    },
    { times: 1 },
  );
  const consulta = page.waitForRequest("**/api/v1/consultas/listaDeTarefas?status=done");
  const filtro = page.getByLabel("Situação", { exact: true });
  await filtro.selectOption("done");
  await consulta;
  try {
    await filtro.selectOption("open");
    await expect(
      coluna(page, "A fazer").getByRole("button", { name: titulo, exact: true }),
    ).toBeVisible();
  } finally {
    liberar();
  }
  await expect(
    coluna(page, "A fazer").getByRole("button", { name: titulo, exact: true }),
  ).toBeVisible();
});

test("capturas do quadro nos dois temas", async ({ page, app, casca }) => {
  test.skip(
    process.env.CAPTURAS !== "1" || casca !== "memoria",
    "As capturas usam os dados sintéticos da casca em memória.",
  );
  test.setTimeout(30_000);
  await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
  await app.abrir();
  await page.locator('nav a[href="/tarefas"]').first().click();
  await page.getByRole("button", { name: "Quadro", exact: true }).click();
  const vazia = coluna(page, "A fazer");
  const emAndamento = coluna(page, "Em andamento");
  const concluidas = coluna(page, "Concluídas");
  await expect(vazia).toContainText("Nenhuma tarefa a fazer.");

  async function retratar(estado: string) {
    for (const [tema, cor] of [
      ["claro", "light"],
      ["grafite", "dark"],
    ] as const) {
      await page.emulateMedia({ colorScheme: cor, reducedMotion: "reduce" });
      const larguras = [1440, 768, 320];
      for (const width of larguras) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(() => document.fonts.ready);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        if (width >= 900) {
          const nova = page.getByRole("button", { name: "Nova tarefa", exact: true });
          expect((await nova.boundingBox())?.width).toBeCloseTo(177, 0);
        }
        await capturarParaAprovacao(
          page,
          {
            ticket: "MC06-02",
            titulo: "Quadro de tarefas",
            tela: "quadro",
            estado,
            tema,
            largura: width,
          },
          { fullPage: true },
        );
      }
    }
  }
  await retratar("vazio");

  const primeira = "Enviar proposta de identidade visual";
  const segunda = "Revisar o capítulo de tipografia";
  const terceira = "Revisar os custos da campanha";
  for (const titulo of [primeira, segunda, terceira]) await app.tarefaDeOntem(titulo);
  await page.reload();
  const cartao = (titulo: string) =>
    page
      .getByRole("listitem")
      .filter({ has: page.getByRole("button", { name: titulo, exact: true }) });
  await cartao(terceira).getByRole("button", { name: "Iniciar" }).click();
  await expect(emAndamento.getByRole("button", { name: terceira, exact: true })).toBeVisible();
  // O cartão também tem uma caixa de seleção para o lote.
  await cartao(segunda)
    .getByRole("checkbox", { name: `Concluir ${segunda}`, exact: true })
    .click();
  await expect(concluidas.getByRole("button", { name: segunda, exact: true })).toBeVisible();
  await retratar("preenchido");

  await alca(page, primeira).focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await expect(emAndamento.getByText("Soltar aqui", { exact: true })).toBeVisible();
  await retratar("destino");

  const soltar = await app.segurarEnvio();
  await page.keyboard.press("Space");
  await soltar("sem_chegar");
  await expect(page.getByRole("alert").filter({ hasText: "Não foi possível mover" })).toBeVisible();
  await retratar("falha");
});

test("dois cartões movidos em abas diferentes convergem para a mesma ordem", async ({
  page,
  app,
  casca,
  context,
}) => {
  test.skip(casca !== "next", "As duas abas usam a mesma conta no serviço de ensaio.");
  const uma = "Mover na primeira aba";
  const outra = "Mover na segunda aba";
  await abrirQuadro(page, app, uma);
  await app.tarefaDeOntem(outra);
  await page.reload();
  const segunda = await context.newPage();
  try {
    await segunda.goto(page.url());
    const iniciar = (aba: Page, titulo: string) =>
      coluna(aba, "A fazer")
        .getByRole("listitem")
        .filter({ has: aba.getByRole("button", { name: titulo, exact: true }) })
        .getByRole("button", { name: "Iniciar", exact: true })
        .click();
    await Promise.all([iniciar(page, uma), iniciar(segunda, outra)]);
    for (const aba of [page, segunda]) {
      await expect(
        aba.getByRole("status").filter({ hasText: "Cartão movido para Em andamento." }),
      ).toBeVisible();
    }
    await Promise.all([page.reload(), segunda.reload()]);
    const ordem = async (aba: Page) => {
      const grupo = coluna(aba, "Em andamento");
      await expect(grupo.getByRole("listitem")).toHaveCount(2);
      return grupo.locator("button[data-tarefa]").allTextContents();
    };
    const [primeiraOrdem, segundaOrdem] = await Promise.all([ordem(page), ordem(segunda)]);
    expect(segundaOrdem).toEqual(primeiraOrdem);
    expect(primeiraOrdem.toSorted()).toEqual([uma, outra]);
  } finally {
    await segunda.close();
  }
});

test("movimentos concorrentes do mesmo cartão mostram a coluna confirmada", async ({
  page,
  app,
  casca,
  context,
}) => {
  test.skip(casca !== "next", "As duas abas usam a mesma conta no serviço de ensaio.");
  const titulo = "Uma tarefa em duas abas";
  await abrirQuadro(page, app, titulo);
  const segunda = await context.newPage();
  try {
    await segunda.goto(page.url());
    await expect(
      coluna(segunda, "A fazer").getByRole("button", { name: titulo, exact: true }),
    ).toBeVisible();
    await coluna(page, "A fazer")
      .getByRole("listitem")
      .filter({ has: page.getByRole("button", { name: titulo, exact: true }) })
      .getByRole("button", { name: "Iniciar", exact: true })
      .click();
    await expect(
      coluna(page, "Em andamento").getByRole("button", { name: titulo, exact: true }),
    ).toBeVisible();
    await alca(segunda, titulo).focus();
    await segunda.keyboard.press("Space");
    await segunda.keyboard.press("ArrowRight");
    await segunda.keyboard.press("ArrowRight");
    await segunda.keyboard.press("Space");
    await expect(segunda.getByRole("alert").filter({ hasText: "Em andamento" })).toBeVisible();
    await expect(
      coluna(segunda, "Em andamento").getByRole("button", { name: titulo, exact: true }),
    ).toBeVisible();
    await expect(
      coluna(segunda, "Concluídas").getByRole("button", { name: titulo, exact: true }),
    ).toHaveCount(0);
    await expect(segunda.getByRole("button", { name: "Tentar de novo" })).toHaveCount(0);
  } finally {
    await segunda.close();
  }
});

async function fotografar(
  page: Page,
  info: TestInfo,
  larguras: number[],
  cena: (quadro: {
    tema: string;
    width: number;
    capturar: (estado: string) => Promise<void>;
  }) => Promise<void>,
  temaEscolhido?: "claro" | "grafite",
) {
  void info;
  for (const [tema, colorScheme] of [
    ["claro", "light"],
    ["grafite", "dark"],
  ] as const) {
    if (temaEscolhido && tema !== temaEscolhido) continue;
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    for (const width of larguras) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => document.fonts.ready);
      await cena({
        tema,
        width,
        async capturar(estado) {
          await capturarParaAprovacao(
            page,
            {
              ticket: "MC06-01",
              titulo: "Situações de tarefas",
              tela: "tarefas",
              estado,
              tema,
              largura: width,
            },
            { fullPage: true },
          );
        },
      });
    }
  }
}

test.describe("capturas das situações de Tarefas", () => {
  test.beforeEach(async ({ page, app, casca }) => {
    test.skip(
      process.env.CAPTURAS !== "1" || casca !== "memoria",
      "As capturas usam os dados sintéticos da casca em memória.",
    );
    await app.abrir();
    await page.evaluate(() => {
      window.memoria.tarefaDeOntem("Conferir autorização para a visita", {
        situacao: "in_progress",
      });
      window.memoria.tarefaDeOntem("Rever as etapas da proposta", { situacao: "paused" });
      window.memoria.tarefaDeOntem("Separar referências para a reunião", { situacao: "cancelled" });
      window.memoria.tarefaDeOntem("Revisar a pauta de amanhã", { prazo: "amanha" });
      window.memoria.tarefaDeOntem("Anotar ideias para o próximo projeto", { prazo: "sem_data" });
      window.memoria.tarefaDeOntem("Organizar os arquivos da semana", { situacao: "done" });
      window.memoria.tarefaDeOntem("Verificar o endereço de entrega");
    });
    await page.locator('nav a[href="/tarefas"]').first().click();
  });

  async function situacao(page: Page, valor: string) {
    const filtros = page.getByRole("button", { name: /^Filtros,/ });
    if (await filtros.isVisible()) await filtros.click();
    await page.getByLabel("Situação", { exact: true }).selectOption(valor);
    if (await filtros.isVisible()) await page.keyboard.press("Escape");
  }

  test("menu e medidas nas três larguras", async ({ page }, info) => {
    const menu = page.getByRole("combobox", { name: "Ações de Verificar o endereço de entrega" });
    const medidas: unknown[] = [];
    await fotografar(page, info, [1440, 420, 320], async ({ tema, width, capturar }) => {
      // O botão de contexto é o caminho visível para ações no celular.
      if (width < 720) {
        const botao = page.getByRole("button", {
          name: "Menu da tarefa Verificar o endereço de entrega",
        });
        await botao.focus();
        const caixa = await botao.boundingBox();
        if (!caixa) throw new Error("Faltou o botão do menu.");
        expect(caixa.x).toBeGreaterThanOrEqual(0);
        expect(caixa.x + caixa.width).toBeLessThanOrEqual(width);
        expect(Math.min(caixa.width, caixa.height)).toBeGreaterThanOrEqual(44);
        medidas.push({ tema, caixa, width });
        await capturar("acionador-do-menu");
        await botao.press("Enter");
        await expect(page.getByRole("menu")).toBeVisible();
        await page.keyboard.press("Escape");
        return;
      }
      await menu.scrollIntoViewIfNeeded();
      const caixa = await menu.evaluate((seletor) => {
        const campo = seletor as HTMLSelectElement;
        const { left, right, width: aberto } = campo.getBoundingClientRect();
        const estilo = getComputedStyle(campo);
        const contexto = document.createElement("canvas").getContext("2d");
        if (contexto) contexto.font = estilo.font;
        const opcoes = Array.from(campo.options, (opcao) => ({
          texto: opcao.text,
          largura: Math.ceil(contexto?.measureText(opcao.text).width ?? 0),
        }));
        return {
          esquerda: Math.round(left),
          direita: Math.round(right),
          controle: Math.round(aberto),
          quebraNaCelula: getComputedStyle(campo.closest("li") ?? campo).overflowWrap,
          quebra: estilo.overflowWrap,
          opcoes,
          maiorOpcao: Math.max(...opcoes.map(({ largura }) => largura)),
        };
      });
      expect(caixa.esquerda).toBeGreaterThanOrEqual(0);
      expect(caixa.direita).toBeLessThanOrEqual(width);
      medidas.push({ tema, width, ...caixa });
      await menu.focus();
      await capturar("acionador-do-menu");
    });
    await info.attach("medidas-menu-tarefas", {
      body: JSON.stringify(medidas, null, 2),
      contentType: "application/json",
    });
    console.log("MEDIDAS MENU TAREFAS", JSON.stringify(medidas));
  });

  for (const tema of ["claro", "grafite"] as const) {
    for (const largura of [1440, 768, 320]) {
      test(`situações, prazos e reabertura · ${tema} · ${largura}`, async ({ page }, info) => {
        const tarefa = (nome: string) => page.getByRole("button", { name: nome, exact: true });
        const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
        await fotografar(
          page,
          info,
          [largura],
          async ({ capturar }) => {
            await expect(page.getByRole("heading", { name: /Próximas/ })).toBeVisible();
            await expect(page.getByRole("heading", { name: /Sem data/ })).toBeVisible();
            await expect(page.getByRole("heading", { name: /Concluídas antes/ })).toBeVisible();
            await capturar("proximas-sem-data-e-concluidas-antes");

            for (const [estado, nome, acao] of [
              ["em-andamento", "Conferir autorização para a visita", "Pausar"],
              ["pausada", "Rever as etapas da proposta", "Iniciar"],
              ["concluida-antes", "Organizar os arquivos da semana", "Reabrir"],
            ] as const) {
              await tarefa(nome).click();
              await expect(detalhe.getByRole("button", { name: acao, exact: true })).toBeVisible();
              await capturar(estado);
              await detalhe.getByRole("button", { name: "Fechar", exact: true }).click();
              // A janela sai pelo histórico: mexer no filtro antes disso é desfeito pela volta.
              await expect(detalhe).toBeHidden();
            }

            await situacao(page, "cancelled");
            await tarefa("Separar referências para a reunião").click();
            await expect(
              detalhe.getByRole("button", { name: "Reabrir", exact: true }),
            ).toBeVisible();
            await capturar("cancelada-oferece-reabrir");
            await detalhe.getByRole("button", { name: "Reabrir", exact: true }).click();
            await expect(detalhe.getByText("A fazer", { exact: true })).toBeVisible();
            await capturar("reaberta");
            // Confere que a tarefa reaberta também pode voltar a ser cancelada.
            await detalhe.getByRole("button", { name: "Cancelar tarefa", exact: true }).click();
            await expect(
              detalhe.getByRole("button", { name: "Reabrir", exact: true }),
            ).toBeVisible();
            await detalhe.getByRole("button", { name: "Fechar", exact: true }).click();
            await expect(detalhe).toBeHidden();
            await situacao(page, "");
          },
          tema,
        );
      });
    }
  }

  test("criação, restauração e falta de permissão", async ({ page }, info) => {
    const tarefa = (nome: string) => page.getByRole("button", { name: nome, exact: true });
    const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
    await fotografar(page, info, [1440, 768, 320], async ({ capturar }) => {
      const restaurar = "Verificar o endereço de entrega";
      await tarefa(restaurar).click();
      await detalhe.getByRole("button", { name: "Excluir tarefa", exact: true }).click();
      await detalhe.getByRole("button", { name: "Confirmar exclusão", exact: true }).click();
      await expect(detalhe).toBeHidden();
      await situacao(page, "deleted");
      await expect(
        page.getByRole("heading", { name: "Excluídas 1 tarefa", exact: true }),
      ).toBeVisible();
      await page
        .getByRole("listitem")
        .filter({ has: page.getByText(restaurar, { exact: true }) })
        .getByRole("button", { name: "Restaurar", exact: true })
        .click();
      await expect(page.getByText("Nenhuma tarefa nesta lista.")).toBeVisible();
      await situacao(page, "");
      await expect(tarefa(restaurar)).toBeVisible();
      await capturar("depois-de-restaurar");

      await page.getByRole("button", { name: "Nova tarefa", exact: true }).click();
      const nova = page.getByRole("dialog", { name: "Nova tarefa" });
      await nova.getByLabel("O que você precisa fazer?").fill("Confirmar o horário da reunião");
      await capturar("criacao");
      await nova.getByRole("button", { name: "Cancelar", exact: true }).click();
      await expect(nova).toBeHidden();

      await page.evaluate(() => {
        window.memoria.falhaDeListar = "sem_permissao";
      });
      await page.locator('nav a[href="/"]').first().click();
      await page.locator('nav a[href="/tarefas"]').first().click();
      await expect(page.getByRole("alert")).toContainText("Você não tem permissão");
      await capturar("sem-permissao");
      await page.evaluate(() => {
        delete window.memoria.falhaDeListar;
        window.dispatchEvent(new Event("focus"));
      });
      await expect(tarefa(restaurar)).toBeVisible();
    });
  });
});

test("capturas do quadro carregando e com erro de leitura", async ({ page, app, casca }, info) => {
  test.skip(
    process.env.CAPTURAS !== "1" || casca !== "memoria",
    "As capturas usam os dados sintéticos da casca em memória.",
  );
  await app.abrir();
  await page.evaluate(() => {
    window.memoria.segurarLista = true;
  });
  await page.locator('nav a[href="/tarefas"]').first().click();
  await page.getByRole("button", { name: "Quadro", exact: true }).click();
  const carregando = page.getByRole("status").filter({ hasText: "Carregando tarefas…" });
  await expect(carregando).toBeVisible();
  await fotografar(page, info, [1440, 768, 320], async ({ capturar }) =>
    capturar("quadro-carregando"),
  );

  await page.evaluate(() => {
    window.memoria.falhaDeListar = "sem_resposta";
    window.memoria.soltarLista();
  });
  await expect(page.getByRole("alert")).toContainText("Sem resposta");
  await fotografar(page, info, [1440, 768, 320], async ({ capturar }) =>
    capturar("quadro-erro-de-leitura"),
  );
});
