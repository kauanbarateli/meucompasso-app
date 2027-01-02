import { fileURLToPath } from "node:url";
import { abrirDestino } from "./abrir-destino.ts";
import { expect, test } from "./casca.ts";

const imagem = fileURLToPath(new URL("../tests/fixtures/imagem-larga.png", import.meta.url));

test("a pasta abre e fecha pelo teclado e permite escolher e remover a capa", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "O projeto e a guarda são da casca web.");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await app.abrir();
  await page.getByRole("link", { name: "Projetos", exact: true }).click();
  await page.getByRole("button", { name: "Novo projeto" }).click();
  const criacao = page.getByRole("dialog", { name: "Novo projeto" });
  await criacao.getByLabel("Nome do projeto").fill("Projeto sintético");
  await criacao.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("heading", { name: "Projeto sintético" })).toBeVisible();
  const tamanho = page.viewportSize();
  await page.setViewportSize({ width: 900, height: 600 });
  const acoes = page.getByRole("region", { name: "Resumo do projeto" });
  await expect(acoes.getByRole("button", { name: "Escolher capa" })).toBeVisible();
  await expect
    .poll(() =>
      acoes.getByRole("button").evaluateAll((botoes) =>
        botoes
          .filter((botao) => {
            const caixa = botao.getBoundingClientRect();
            return (
              caixa.bottom > innerHeight ||
              !botao.contains(
                document.elementFromPoint(
                  caixa.left + caixa.width / 2,
                  caixa.top + caixa.height / 2,
                ),
              )
            );
          })
          .map((botao) => botao.textContent),
      ),
    )
    .toEqual([]);
  if (tamanho) await page.setViewportSize(tamanho);
  await page.getByRole("button", { name: "‹ Todos os projetos" }).click();
  const pasta = page.getByRole("button", { name: /Pasta Projeto sintético/ });
  const menu = page.getByRole("button", { name: "Menu do projeto Projeto sintético" });
  const escolher = page.getByRole("menuitem", { name: "Escolher capa" });
  const janela = page.getByRole("dialog", { name: "Capa do projeto" });
  await menu.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Abrir" })).toBeFocused();
  await expect(escolher).toBeEnabled();
  await page.keyboard.press("ArrowDown");
  await expect(escolher).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(janela).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(janela).toBeHidden();
  await expect(menu).toBeFocused();
  await pasta.click({ button: "right" });
  await escolher.click();
  await expect(janela).toBeVisible();
  await janela.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(janela).toBeHidden();
  await expect(pasta).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(pasta).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: "Abrir projeto Projeto sintético" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pasta).toHaveAttribute("aria-expanded", "false");
  await expect(pasta).toBeFocused();
  await page.keyboard.press("Space");
  await page.getByRole("button", { name: "Abrir projeto Projeto sintético" }).click();
  await page.getByRole("button", { name: "Escolher capa" }).click();
  const recorte = page.getByRole("dialog", { name: "Capa do projeto" });
  await recorte.getByLabel("Escolher imagem JPEG ou PNG").setInputFiles(imagem);
  await expect(recorte.getByRole("img", { name: "Prévia do recorte" })).toBeVisible();
  await recorte.getByRole("button", { name: "Aplicar recorte" }).click();
  await expect(recorte).toBeHidden();
  await expect(page.locator(".projetos-pasta-capa img")).toHaveAttribute("src", /^data:image\//);
  await page.getByRole("button", { name: "Remover capa" }).click();
  await expect(page.locator(".projetos-pasta-capa img")).toHaveCount(0);
});

test("o histórico mostra destinatário e link somente enquanto há acesso", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "O histórico depende da leitura online do serviço.");
  let acessivel = true;
  await page.route("**/api/v1/consultas/historicoDeDelegacoesDoProjeto", (rota) =>
    rota.fulfill({
      json: {
        data: {
          continuar: null,
          itens: [
            {
              id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0d02",
              dia: "2026-12-27",
              pessoas: acessivel ? ["Pessoa sintética"] : null,
              url: acessivel ? "https://app.clickup.com/t/tarefa-sintetica" : null,
            },
          ],
        },
      },
    }),
  );
  await app.abrir();
  await page.getByRole("link", { name: "Projetos", exact: true }).click();
  await page.getByRole("button", { name: "Novo projeto" }).click();
  const criacao = page.getByRole("dialog", { name: "Novo projeto" });
  await criacao.getByLabel("Nome do projeto").fill("Projeto sintético");
  await criacao.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByText(/Delegada em/)).toContainText("Pessoa sintética");
  await expect(page.getByRole("link", { name: "Abrir no ClickUp" })).toBeVisible();
  acessivel = false;
  await page.getByRole("button", { name: "‹ Todos os projetos" }).click();
  await page.getByRole("button", { name: /Pasta Projeto sintético/ }).click();
  await page.getByRole("button", { name: "Abrir projeto Projeto sintético" }).click();
  await expect(page.getByText(/Delegada em/)).toBeVisible();
  await expect(page.getByText("Pessoa sintética")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Abrir no ClickUp" })).toHaveCount(0);
});

for (const largura of [320, 1440]) {
  for (const tema of ["claro", "grafite"] as const) {
    test(`ações dos blocos do projeto cabem em ${largura}, ${tema}`, async ({
      page,
      app,
      casca,
    }) => {
      test.skip(casca !== "next", "O projeto é criado na casca web.");
      await page.setViewportSize({ width: largura, height: 900 });
      await app.abrir();
      await page.evaluate(
        (valor) => document.documentElement.setAttribute("data-mc-theme", valor),
        tema,
      );
      if (largura <= 1000)
        await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
      await page.getByRole("link", { name: "Projetos", exact: true }).click();
      await page.getByRole("button", { name: "Novo projeto" }).click();
      const criacao = page.getByRole("dialog", { name: "Novo projeto" });
      await criacao.getByLabel("Nome do projeto").fill("Projeto sintético");
      await criacao.getByRole("button", { name: "Salvar" }).click();
      await expect(page.getByRole("heading", { name: "Projeto sintético" })).toBeVisible();
      const itens = page.locator(".projetos-itens");
      await expect(itens.getByRole("button", { name: "Vincular", exact: true })).toBeVisible();
      const medidas = await page
        .locator(".projetos-pagina .bloco:has(.bloco-acao > .botao)")
        .evaluateAll((blocos) =>
          blocos.map((bloco) => {
            const botao = bloco.querySelector<HTMLElement>(".bloco-acao > .botao");
            if (!botao) throw new Error("Ação sem botão.");
            const caixa = bloco.getBoundingClientRect();
            const acao = botao.getBoundingClientRect();
            const texto = document.createRange();
            texto.selectNodeContents(botao);
            const conteudo = texto.getBoundingClientRect();
            return {
              titulo: bloco.querySelector("h3")?.textContent,
              cabe: acao.left >= caixa.left - 0.5 && acao.right <= caixa.right + 0.5,
              textoCabe: conteudo.left >= acao.left - 0.5 && conteudo.right <= acao.right + 0.5,
            };
          }),
        );
      expect(medidas.some((medida) => medida.titulo === "Itens ligados")).toBe(true);
      for (const medida of medidas) {
        expect(medida.cabe, `${medida.titulo}: botão`).toBe(true);
        expect(medida.textoCabe, `${medida.titulo}: conteúdo`).toBe(true);
      }
    });
  }
}

const nomeLongo = "Encontro de artistas e planejamento do calendário de exposições da região norte";
const modelo = {
  version: 1,
  arquivado: false,
  capa_id: null,
  capa_pendente_id: null,
  proxima: null,
  folhas: [],
  progresso: { concluidas: 0, contam: 0, canceladas: 0, porcentagem: null },
};
const abertas = ["Aprovar a paleta", "Fechar a capa", "Revisar o ensaio"].map((title, indice) => ({
  id: `0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0c2${indice}`,
  title,
}));
const lista = {
  hoje: "2026-03-16",
  entregas: [],
  projetos: [
    {
      ...modelo,
      id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0c01",
      nome: "Aurora",
      folhas: abertas,
      progresso: { concluidas: 4, contam: 7, canceladas: 1, porcentagem: 57 },
    },
    {
      ...modelo,
      id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0c02",
      nome: nomeLongo,
      progresso: { concluidas: 1, contam: 1, canceladas: 0, porcentagem: 100 },
    },
    { ...modelo, id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0c03", nome: "Caderno" },
    { ...modelo, id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0c04", nome: "Encerrado", arquivado: true },
  ],
};

test.describe("pastas de Projetos em memória", () => {
  test.beforeEach(async ({ app, page, casca }) => {
    test.skip(casca !== "memoria", "A ponte simulada permite variar as folhas da mesma leitura.");
    await app.abrir();
    await page.evaluate((dados) => {
      window.memoria.projetosDeProva = dados;
    }, lista);
    // Em 390 px, o quarto atalho não cabe na barra.
    if ((page.viewportSize()?.width ?? 1440) <= 1000)
      await abrirDestino(page, "/projetos", "Projetos");
    else await page.getByRole("link", { name: "Projetos", exact: true }).click();
    await expect(page.getByRole("button", { name: /^Pasta Aurora/ })).toBeVisible();
  });

  test("a segunda pasta recebe o clique ao lado do assistente e a leitura vazia é válida", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByText("Nenhum material ligado a projetos.")).toBeVisible();
    await page.getByRole("checkbox", { name: "Selecionar Aurora" }).check();
    const segundo = page.getByRole("button", { name: /^Menu do projeto Encontro/ });
    await segundo.click();
    await expect(page.getByRole("menuitem", { name: "Abrir", exact: true })).toBeVisible();
  });

  test("a prévia deixa a linha inteira acima da próxima folha em Projetos e no Painel", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const tela of ["Projetos", "Painel"]) {
      if (tela === "Painel") {
        await page.getByRole("link", { name: "Painel", exact: true }).click();
      }
      const pasta = page.locator(".projetos-pasta").filter({ hasText: "Aurora" });
      const folhas = pasta.locator(".projetos-pasta-folha");
      await expect(folhas).toHaveCount(3);
      await pasta.getByRole("button", { name: /^Pasta Aurora/ }).focus();
      await expect(pasta.locator(".projetos-pasta-folhas")).toHaveCSS("opacity", "1");
      await page.evaluate(() => document.fonts.ready);
      for (const width of [320, 390, 768, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        // O giro pode encostar a próxima folha na ponta da linha mesmo com espaço no centro.
        const folgas = await folhas.evaluateAll((itens) =>
          itens.slice(1).map((seguinte, i) => {
            const linha = itens[i]?.querySelector("span");
            if (!linha) throw new Error("Folha sem título");
            return seguinte.getBoundingClientRect().top - linha.getBoundingClientRect().bottom;
          }),
        );
        expect(folgas, tela).toHaveLength(2);
        expect(Math.min(...folgas), `${tela} em ${width}px`).toBeGreaterThanOrEqual(2);
      }
    }
  });

  test("revela com mouse e foco, inverte o movimento e volta da folha com Escape", async ({
    page,
  }) => {
    const pasta = page.getByRole("button", { name: /^Pasta Aurora/ });
    const folhas = page.locator(".projetos-pasta-folhas");
    const tarefa = page.getByRole("link", { name: "Fechar a capa" });
    await page.mouse.move(1, 1);
    await expect(folhas).toHaveCSS("opacity", "0");
    await pasta.hover();
    await expect(folhas).toHaveCSS("opacity", "1");
    await expect(tarefa).toHaveCount(0);
    await page.mouse.move(1, 1);
    await expect(folhas).toHaveCSS("opacity", "0");
    await pasta.focus();
    await expect(folhas).toHaveCSS("opacity", "1");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await expect(pasta).toHaveAttribute("aria-expanded", "false");
    await pasta.press("Enter");
    await expect(folhas.getByRole("link")).toHaveText(abertas.map((folha) => folha.title));
    await tarefa.press("Escape");
    await expect(pasta).toBeFocused();
    await expect(pasta).toHaveAttribute("aria-expanded", "false");
    await pasta.click();
    await page.getByRole("heading", { name: "Projetos", exact: true }).click();
    await expect(pasta).toHaveAttribute("aria-expanded", "false");
    await pasta.press("Enter");
    await tarefa.click();
    await expect(page).toHaveURL(new RegExp(`/tarefas\\?tarefa=${abertas[1]?.id}$`));
  });

  test("a caixa e o menu ficam alinhados dentro da capa", async ({ page }) => {
    await page.getByLabel("Selecionar Aurora").press("Space");
    await expect(page.getByRole("status").filter({ hasText: "1 projeto selecionado" })).toHaveText(
      "1 projeto selecionado",
    );
    for (const width of [390, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const medidas = await page.locator(".projetos-cartoes .menu-contexto").evaluateAll((pastas) =>
        pastas.map((pasta) => {
          const caixa = pasta.querySelector("input")?.getBoundingClientRect();
          const menu = pasta.querySelector('[aria-haspopup="menu"]')?.getBoundingClientRect();
          const capa = pasta.querySelector(".projetos-pasta-capa")?.getBoundingClientRect();
          if (!caixa || !menu || !capa) throw new Error("Falta um controle da pasta.");
          return {
            folga: caixa.top - capa.top - capa.height * 0.12,
            desvio: Math.abs(caixa.top + caixa.height / 2 - menu.top - menu.height / 2),
          };
        }),
      );
      expect(medidas.length).toBeGreaterThan(0);
      for (const medida of medidas) {
        expect(medida.folga).toBeGreaterThanOrEqual(8);
        expect(medida.desvio).toBeLessThan(1);
      }
    }
  });

  test("seleciona por intervalo e mantém vazios, concluídos e arquivados sem folhas", async ({
    page,
  }) => {
    const pasta = page.getByRole("button", { name: /^Pasta Aurora/ });
    await pasta.press("Shift+ArrowDown");
    await expect(page.getByRole("checkbox", { name: /^Selecionar /, checked: true })).toHaveCount(
      2,
    );
    const segunda = page.getByRole("button", { name: /^Pasta Encontro/ });
    await segunda.press("Enter");
    await expect(
      page.locator(".projetos-pasta[data-aberta]").getByText("Sem tarefas abertas"),
    ).toBeVisible();
    await segunda.press("Escape");
    await expect(segunda).toBeFocused();
    await expect(page.getByRole("checkbox", { name: /^Selecionar /, checked: true })).toHaveCount(
      2,
    );
    await segunda.press("Escape");
    await expect(page.getByRole("checkbox", { name: /^Selecionar /, checked: true })).toHaveCount(
      0,
    );
    await expect(page.locator(".projetos-pasta-folha")).toHaveCount(3);
    await expect(page.getByRole("button", { name: /^Pasta Caderno: Sem etapas/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Restaurar", exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Painel", exact: true }).click();
    const bloco = page.locator(".projetos-do-painel");
    await expect(bloco.getByRole("button", { name: /^Pasta / })).toHaveCount(3);
    await expect(bloco).not.toContainText("Encerrado");
    await bloco.getByRole("button", { name: /^Pasta Aurora/ }).press("Enter");
    await expect(bloco.getByRole("link")).toHaveText(abertas.map((folha) => folha.title));
  });

  test("sem movimento nem vidro, o nome e o avanço cabem nas mudanças de coluna", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const pasta = page.locator(".projetos-pasta").filter({ hasText: nomeLongo });
    const vidro = await pasta.locator(".projetos-pasta-frente").evaluate((el) => {
      const estilo = getComputedStyle(el, "::before");
      return {
        imagem: estilo.backgroundImage,
        previsto: estilo.getPropertyValue("--mc-vidro-frente").includes("linear-gradient"),
      };
    });
    if (vidro.previsto) expect(vidro.imagem).toMatch(/^linear-gradient\(.*18%/);
    await page.evaluate(() =>
      document.documentElement.setAttribute("data-mc-sem-transparencia", ""),
    );
    await expect(pasta.locator("strong")).toHaveText("100%");
    await expect(page.locator(".projetos-pasta-folhas")).toHaveCSS(
      "transition-duration",
      /^0s(, 0s)*$/,
    );
    const frente = await pasta.locator(".projetos-pasta-frente").evaluate((el) => {
      const estilo = getComputedStyle(el, "::before");
      return {
        filtro: estilo.backdropFilter,
        duracao: estilo.transitionDuration,
        fundo: estilo.backgroundColor,
        imagem: estilo.backgroundImage,
      };
    });
    expect(frente.filtro).toBe("none");
    expect(frente.imagem).toBe("none");
    expect(frente.duracao).toBe("0s");
    expect(frente.fundo).toMatch(/^rgb\(/);
    for (const width of [320, 390, 559, 560, 719, 720, 768, 900, 901, 1024, 1280, 1440, 1660]) {
      await page.setViewportSize({ width, height: 900 });
      const cabe = await pasta.evaluate((el) => {
        const caixa = el.getBoundingClientRect();
        return (
          document.documentElement.scrollWidth <= innerWidth &&
          caixa.right <= innerWidth + 0.5 &&
          caixa.left >= 0 &&
          [...el.querySelectorAll(".projetos-cartao-nome, strong, progress")].every((item) => {
            const pos = item.getBoundingClientRect();
            return (
              pos.left >= caixa.left &&
              pos.right <= caixa.right + 0.5 &&
              pos.width > 0 &&
              item.scrollWidth <= item.clientWidth + 1 &&
              item.scrollHeight <= item.clientHeight + 1
            );
          })
        );
      });
      expect(cabe, `Nome e porcentagem em ${width}px`).toBe(true);
    }
  });

  test.describe("toque", () => {
    test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
    test("abre sem depender do mouse e troca de pasta", async ({ page }) => {
      const primeira = page.getByRole("button", { name: /^Pasta Aurora/ });
      await primeira.tap();
      await expect(page.getByRole("link", { name: "Fechar a capa" })).toBeVisible();
      const outra = page.getByRole("button", { name: /^Pasta Caderno/ });
      await outra.tap();
      await expect(primeira).toHaveAttribute("aria-expanded", "false");
      await expect(outra).toHaveAttribute("aria-expanded", "true");
      await expect(
        page.locator(".projetos-pasta[data-aberta]").getByText("Sem tarefas abertas"),
      ).toBeVisible();
    });
  });
});

test("uma recusa de acesso esconde as pastas já lidas na lista e no Painel", async ({
  app,
  page,
  casca,
}) => {
  test.skip(casca !== "next", "A resposta de acesso é simulada pela API da web.");
  await app.abrir();
  let negar = false;
  await page.route("**/api/v1/consultas/projetos", (rota) =>
    negar
      ? rota.fulfill({
          status: 403,
          json: { error: { code: "sem_permissao", message: "Sem permissão." } },
        })
      : rota.fulfill({ json: { data: lista } }),
  );
  await page.getByRole("link", { name: "Projetos", exact: true }).click();
  const pasta = page.getByRole("button", { name: /^Pasta Aurora/ });
  await pasta.press("Enter");
  await expect(page.getByRole("link", { name: "Fechar a capa" })).toBeVisible();
  negar = true;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const aviso = "Esta conta não pode ver os projetos aqui.";
  await expect(page.getByText(aviso)).toBeVisible();
  await expect(page.locator(".projetos-pasta")).toHaveCount(0);
  await page.getByRole("link", { name: "Painel", exact: true }).click();
  const bloco = page.locator(".projetos-do-painel");
  await expect(bloco.getByText(aviso)).toBeVisible();
  await expect(bloco.locator(".projetos-pasta")).toHaveCount(0);
});

test("arquivar e restaurar mantém três folhas reais e conta as quatro tarefas", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "O vínculo e o arquivamento passam pelo banco da web.");
  await app.abrir();
  await page.getByRole("link", { name: "Projetos", exact: true }).click();
  await page.getByRole("button", { name: "Novo projeto" }).click();
  const criacao = page.getByRole("dialog", { name: "Novo projeto" });
  await criacao.getByLabel("Nome do projeto").fill("Exposição");
  await criacao.getByRole("button", { name: "Salvar", exact: true }).click();
  const tarefa = page.getByRole("dialog", { name: "Nova tarefa" });
  for (const titulo of ["Reservar a sala", "Conferir a prova", "Aprovar o texto", "Imprimir"]) {
    await page.getByRole("button", { name: "Nova tarefa", exact: true }).click();
    await tarefa.getByLabel("Tarefa", { exact: true }).fill(titulo);
    await tarefa.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(tarefa).toBeHidden();
  }
  await page.getByRole("button", { name: "‹ Todos os projetos" }).click();
  const pasta = page.getByRole("button", { name: "Pasta Exposição: 0 de 4 tarefas, 0%" });
  await expect(pasta).toBeVisible();
  await page.getByRole("checkbox", { name: "Selecionar Exposição" }).click();
  await page.getByRole("button", { name: "Arquivar selecionados" }).click();
  const restaurar = page.getByRole("button", { name: "Restaurar", exact: true });
  await expect(restaurar).toBeVisible();
  await expect(pasta).toHaveCount(0);
  await restaurar.click();
  await pasta.press("Enter");
  await expect(
    page.getByRole("list", { name: "Tarefas de Exposição" }).getByRole("link"),
  ).toHaveText(["Aprovar o texto", "Conferir a prova", "Imprimir"]);
});
