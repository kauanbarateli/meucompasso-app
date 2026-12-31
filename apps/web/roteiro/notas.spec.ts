// capturas: MS-15 --project=next
/** Escrever, sair, voltar e transformar uma captura em nota, como a pessoa faz. */

import { fileURLToPath } from "node:url";
import { documentoDoTexto, escreverDocumento } from "@app/notas/dominio";
import type { Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { abrirDestino } from "./abrir-destino.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { type Casca, cartaoDaNota, criarConta, expect, notaSalva, test } from "./casca.ts";
import { subirComCofre } from "./servico-com-cofre.ts";

const diretorio = fileURLToPath(new URL("../../../test-results/fidelidade/", import.meta.url));
const soCapturas = process.env.MS15_CAPTURAS === "1";

test.beforeEach(({ casca }, info) => {
  test.skip(
    soCapturas !== info.tags.includes("@ms15-capturas"),
    "Rodada exclusiva de capturas de Notas.",
  );
  test.skip(casca !== "next", "As notas gravam no serviço.");
});

const texto = (page: Page) => page.getByRole("textbox", { name: "Texto da nota" });
const barra = (page: Page) => page.getByRole("toolbar", { name: "Formatação" });

async function abrirNotas(page: Page, app: Casca) {
  await app.abrir();
  await expect(page.locator("html[data-vigia]")).toBeAttached();
  await abrirDestino(page, ENDERECOS.notas);
  await expect(page.getByRole("heading", { name: "Notas", level: 1 })).toBeVisible();
}

test("escreve, salva sozinho e continua lá depois de recarregar", async ({ page, app }) => {
  await abrirNotas(page, app);
  await page.getByRole("button", { name: "Nova nota", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Título" })).toBeFocused();
  await page.keyboard.type("Reunião sintética");
  await texto(page).click();
  await barra(page).getByRole("button", { name: "Lista", exact: true }).click();
  await page.keyboard.type("primeiro ponto");
  await page.keyboard.press("Enter");
  await page.keyboard.type("segundo ponto");

  await expect(notaSalva(page)).toBeVisible({ timeout: 15_000 });
  await page.reload();
  await cartaoDaNota(page, "Reunião sintética").click();

  await expect(texto(page).getByRole("listitem")).toHaveText(["primeiro ponto", "segundo ponto"]);
});

test("sair da nota grava na hora, e o texto volta como estava", async ({ page, app }) => {
  await abrirNotas(page, app);
  await page.getByRole("button", { name: "Nova nota", exact: true }).click();
  await texto(page).click();
  await page.keyboard.type("Texto escrito e largado em seguida");

  await app.enviando(async () => {
    await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  });
  await abrirDestino(page, ENDERECOS.notas);
  await cartaoDaNota(page, "Texto escrito e largado").click();

  await expect(texto(page)).toContainText("Texto escrito e largado em seguida");
});

test("a nota nova que ficou vazia não é guardada", async ({ page, app }) => {
  await abrirNotas(page, app);
  await page.getByRole("button", { name: "Nova nota", exact: true }).click();
  await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  await abrirDestino(page, ENDERECOS.notas);

  await expect(page.getByText("Nenhuma nota aqui.")).toBeVisible();
});

test("uma captura vira nota, que diz de onde veio", async ({ page, app }) => {
  await app.abrir();
  await expect(page.locator("html[data-vigia]")).toBeAttached();
  await page.getByRole("button", { name: "Capturar" }).click();
  const janela = page.getByRole("dialog", { name: "Capturar" });
  await janela.getByLabel("O que você quer guardar?").fill("Ideia que vira nota");
  await janela.getByRole("button", { name: "Escolher destino" }).click();
  await janela.getByRole("button", { name: "Nota" }).click();
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(page.locator(".captura-aviso")).toContainText("Virou nota.");

  await abrirDestino(page, ENDERECOS.notas);
  await cartaoDaNota(page, "Ideia que vira nota").click();

  await expect(page.getByRole("link", { name: /Veio de uma captura de/ })).toBeVisible();
  await expect(texto(page)).toContainText("Ideia que vira nota");
});

test("estreita, a nota fica acima da lista e voltar devolve o foco", async ({ page, app }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await abrirNotas(page, app);
  await page.getByRole("button", { name: "Nova nota rápida" }).click();
  const janela = page.getByRole("dialog", { name: "Nova nota" });
  await janela.getByLabel("Anotação").fill("Referências para a próxima reunião");
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela).toHaveCount(0);

  const cartao = cartaoDaNota(page, "Referências para a próxima");
  await cartao.click();
  await expect(texto(page)).toBeVisible();
  await expect(cartao).toBeVisible();
  await expect(cartao).toHaveAttribute("aria-current", "true");
  const painel = page.getByRole("region", { name: "Nota aberta" });
  await expect(painel).toBeFocused();
  const posicoes = await page.locator(".notas-colunas").evaluate((colunas) => ({
    fimDoEditor: colunas.querySelector(".notas-painel")?.getBoundingClientRect().bottom,
    inicioDaLista: colunas.querySelector(".notas-indice")?.getBoundingClientRect().top,
  }));
  expect(posicoes.inicioDaLista).toBeGreaterThan(posicoes.fimDoEditor ?? Infinity);
  await page.goBack();

  await expect(cartao).toBeFocused();
  await expect(texto(page)).toHaveCount(0);
});

test("arquiva, exclui e restaura, e nada se perde no caminho", async ({ page, app }) => {
  await abrirNotas(page, app);
  await page.getByRole("button", { name: "Nova nota", exact: true }).click();
  await page.keyboard.type("Roteiro da viagem");
  await texto(page).click();
  await page.keyboard.type("Passagens e hospedagem");
  await expect(notaSalva(page)).toBeVisible({ timeout: 15_000 });

  await page.getByRole("button", { name: "Arquivar", exact: true }).click();
  await expect(page.getByText("Nota arquivada.")).toBeVisible();
  await page.getByRole("button", { name: "Arquivadas" }).click();
  await cartaoDaNota(page, "Roteiro da viagem").click();
  await expect(texto(page)).toContainText("Passagens e hospedagem");

  await page.getByRole("button", { name: "Excluir nota" }).click();
  await page.getByRole("button", { name: "Excluídas" }).click();
  await page.getByRole("button", { name: "Restaurar Roteiro da viagem" }).click();

  await expect(page.getByText("Nota restaurada.")).toBeVisible();
});

test("o endereço de link volta ao campo depois de Escape e do segundo clique", async ({
  page,
  app,
}) => {
  await abrirNotas(page, app);
  await page.getByRole("button", { name: "Nova nota", exact: true }).click();
  const botao = barra(page).getByRole("button", { name: "Link", exact: true });
  await botao.click();
  const endereco = page.getByLabel("Endereço do link");
  await endereco.pressSequentially("https://exemplo.invalid/sintetico");
  await page.keyboard.press("Escape");
  await expect(endereco).toHaveCount(0);
  await botao.click();
  await expect(endereco).toHaveValue("https://exemplo.invalid/sintetico");
  await botao.click();
  await botao.click();
  await expect(endereco).toHaveValue("https://exemplo.invalid/sintetico");
});

test("a tela de notas mantém margens, controles e conteúdo visível na largura estreita", async ({
  page,
  app,
}) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await abrirNotas(page, app);
  const tela = page.locator(".notas");
  // A V4 usa as margens de 32, 24 e 16, mantendo o índice fora da folha.
  await expect(tela).toHaveCSS("padding-left", "32px");
  await expect(tela).toHaveCSS("padding-right", "32px");
  await page.getByRole("button", { name: "Nova nota rápida" }).click();
  const janela = page.getByRole("dialog", { name: "Nova nota" });
  await janela.getByLabel("Anotação").fill("Nota visual sintética");
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela).toHaveCount(0);
  const caixa = page.getByRole("checkbox", { name: "Selecionar Nota visual sintética" });
  await expect(caixa.locator("xpath=ancestor::label[contains(@class, 'selecao')]")).toHaveCount(1);
  const cartao = cartaoDaNota(page, "Nota visual sintética");
  const caderno = cartao.locator(".notas-cartao-caderno");
  const linhas = await caderno.evaluate((elemento) => {
    const estilo = getComputedStyle(elemento);
    return elemento.getBoundingClientRect().height / Number.parseFloat(estilo.lineHeight);
  });
  expect(linhas).toBeLessThan(1.5);
  await cartao.click();
  const titulo = page.getByRole("textbox", { name: "Título" });
  await expect(titulo).toBeVisible();
  await expect(page.getByRole("heading", { name: "Recentes" })).toBeVisible();
  await expect(page.locator(".notas-painel")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(page.locator(".notas-painel")).toHaveCSS("border-radius", "24px");
  await expect(texto(page)).toHaveCSS("font-size", "18px");
  await conferirBarra(page);
  await expect(barra(page).getByRole("button", { name: "Negrito" })).toHaveClass(/botao--suave/);
  const posicao = await page.locator(".nota-aberta").evaluate((raiz) => {
    const editor = raiz.querySelector(".nota-editor");
    const relacoes = raiz.querySelector(".nota-relacoes");
    return Boolean(
      editor &&
        relacoes &&
        editor.compareDocumentPosition(relacoes) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });
  expect(posicao).toBe(true);
  for (const largura of [1024, 768, 390, 320]) {
    await page.setViewportSize({ width: largura, height: 800 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await conferirBarra(page);
    if (largura === 390) {
      await expect(tela).toHaveCSS("padding-left", "24px");
      await expect(tela).toHaveCSS("padding-right", "24px");
      await expect(texto(page)).toHaveCSS("font-size", "16px");
    }
  }
  await expect(tela).toHaveCSS("padding-left", "16px");
  await expect(tela).toHaveCSS("padding-right", "16px");
  await expect(texto(page)).toBeVisible();
  await page.evaluate(() => document.documentElement.setAttribute("data-mc-theme", "grafite"));
  await expect(texto(page)).toBeVisible();
  await expect(page.locator(".notas-painel")).toHaveCSS("background-color", "rgb(39, 40, 46)");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(texto(page)).toBeVisible();
  await expect(texto(page)).toContainText("Nota visual sintética");
  await expect(page.getByRole("heading", { name: "Nenhuma nota aberta" })).toHaveCount(0);
});

/** Conferir as caixas, e não só o flex-wrap, detecta controles fora da folha. */
async function conferirBarra(page: Page) {
  await expect(barra(page)).toBeVisible();
  const visual = await barra(page).evaluate((raiz) => {
    const area = raiz.getBoundingClientRect();
    const botoes = Array.from(raiz.querySelectorAll("button"))
      .filter((botao) => botao.getClientRects().length > 0)
      .map((botao) => botao.getBoundingClientRect());
    return {
      linhas: new Set(botoes.map((caixa) => Math.round(caixa.y))).size,
      dentro: botoes.every(
        (caixa) =>
          caixa.left >= area.left &&
          caixa.right <= area.right &&
          caixa.width >= 30 &&
          caixa.height >= 40,
      ),
      quantidade: botoes.length,
      largura: area.width,
      semRolagem: document.documentElement.scrollWidth <= window.innerWidth,
    };
  });
  expect(visual.linhas).toBe(1);
  expect(visual.dentro).toBe(true);
  expect(visual.semRolagem).toBe(true);
  expect(visual.quantidade).toBe(visual.largura < 490 ? 8 : 11);
}

test("os formatos preservam a seleção e o histórico ao mudar a largura", async ({ page, app }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await abrirNotas(page, app);
  await page.getByRole("button", { name: "Nova nota", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Título" })).toBeFocused();
  await texto(page).click();
  await page.keyboard.insertText("O desenho das marés");
  await expect(texto(page)).toHaveText("O desenho das marés");
  const acao = (name: string) => barra(page).getByRole("button", { name, exact: true });
  await page.setViewportSize({ width: 320, height: 800 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await conferirBarra(page);
  await acao("Desfazer edição").click();
  await expect(texto(page)).toHaveText("");
  await acao("Refazer edição").click();
  await expect(texto(page)).toHaveText("O desenho das marés");
  await expect(texto(page)).toBeFocused();
  // Início e fim da linha visual dependem do cursor que Refazer devolveu.
  // Selecionar tudo passa pelo próprio comando do editor, inclusive a 320 px.
  await page.keyboard.press("ControlOrMeta+a");
  await expect
    .poll(() =>
      texto(page).evaluate((alvo) => {
        const selecao = alvo.ownerDocument.getSelection();
        return selecao && alvo.contains(selecao.anchorNode) ? selecao.toString().trim() : "";
      }),
    )
    .toBe("O desenho das marés");
  await acao("Negrito").click();
  await expect(texto(page).locator("strong")).toHaveText("O desenho das marés");
  await expect(acao("Negrito")).toHaveAttribute("aria-pressed", "true");
  // A citação atua no parágrafo do cursor, e não na seleção do documento inteiro.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await expect
    .poll(() => texto(page).evaluate(() => document.getSelection()?.isCollapsed))
    .toBe(true);
  await acao("Mais formatos").press("Enter");
  await expect(acao("Mais formatos")).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("ArrowRight");
  await expect(acao("Título")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(acao("Mais formatos")).toBeFocused();
  await acao("Mais formatos").press("Enter");
  for (const nome of ["Título", "Subtítulo", "Citação", "Código"]) {
    await expect(acao(nome)).toBeVisible();
  }
  await acao("Citação").click();
  await expect(texto(page).locator("blockquote strong")).toHaveText("O desenho das marés");
  await expect(texto(page)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(texto(page)).not.toBeFocused();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await conferirBarra(page);
  await expect(acao("Citação")).toHaveAttribute("aria-pressed", "true");
  await expect(texto(page).locator("blockquote strong")).toHaveText("O desenho das marés");
});

test("espera os cadernos, permite repetir uma falha e explica a falta de acesso", async ({
  page,
  app,
}) => {
  let liberar = () => {};
  const espera = new Promise<void>((pronto) => {
    liberar = pronto;
  });
  const caminho = "**/api/v1/consultas/cadernos**";
  await page.route(caminho, async (rota) => {
    await espera;
    await rota.fulfill({
      status: 503,
      json: { error: { code: "indisponivel", message: "Falha sintética." } },
    });
  });
  try {
    await abrirNotas(page, app);
    await expect(page.getByRole("status").filter({ hasText: "Carregando notas" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Nova nota", exact: true })).toBeDisabled();
  } finally {
    liberar();
  }
  await expect(page.getByText("Não foi possível carregar as notas.")).toBeVisible();
  await page.unroute(caminho);
  await page.locator(".notas").getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByText("Nenhuma nota aqui.")).toBeVisible();
  await page.route(caminho, (rota) =>
    rota.fulfill({
      status: 403,
      json: { error: { code: "sem_permissao", message: "Sem permissão." } },
    }),
  );
  await page.reload();
  await expect(page.getByText("Você não tem permissão para ver estas notas.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Nova nota", exact: true })).toBeDisabled();
});

async function capturar(page: Page, estado: "vazio" | "aberta" | "nova") {
  for (const tema of ["claro", "grafite"] as const) {
    await page.emulateMedia({
      colorScheme: tema === "claro" ? "light" : "dark",
      reducedMotion: "reduce",
    });
    await page.evaluate(
      (valor) => document.documentElement.setAttribute("data-mc-theme", valor),
      tema,
    );
    for (const largura of [1440, 390]) {
      await page.setViewportSize({ width: largura, height: 900 });
      await page.evaluate(async () => {
        await document.fonts.ready;
        window.scrollTo(0, 0);
      });
      if (estado !== "vazio") await conferirBarra(page);
      await expect(page.getByRole("heading", { name: "Recentes" })).toBeVisible();
      await capturarParaAprovacao(
        page,
        {
          ticket: "MS-15",
          titulo: "Notas",
          tela: "notas",
          estado,
          tema,
          largura,
        },
        { diretorio, fullPage: true },
      );
    }
  }
}

test("MS-15 · capturas de Notas", { tag: "@ms15-capturas" }, async ({ browser }) => {
  test.setTimeout(240_000);
  const pessoa = await criarConta();
  // A sessão e o banco precisam do mesmo relógio. Este auxiliar sobe o build sem
  // congelar a data. O UUID de teste do Cofre não pertence à conta das capturas.
  const servico = await subirComCofre("start", crypto.randomUUID());
  try {
    const contexto = await browser.newContext({
      baseURL: servico.origem,
      locale: "pt-BR",
      timezoneId: "America/Sao_Paulo",
      reducedMotion: "reduce",
    });
    try {
      const page = await contexto.newPage();
      const origin = servico.origem;
      const sessao = await page.request.post("/api/entrar", {
        headers: { origin },
        data: { email: pessoa.email, senha: pessoa.senha },
      });
      expect(sessao.ok()).toBe(true);
      await page.goto(ENDERECOS.notas);
      await expect(page.getByText("Nenhuma nota aqui.")).toBeVisible();
      await capturar(page, "vazio");

      async function criar(command: string, campos: Record<string, unknown>) {
        const id = crypto.randomUUID();
        const resposta = await page.request.post("/api/v1/comandos", {
          headers: { origin, "x-app-account": pessoa.titular },
          data: {
            contract: "sync/v1",
            command,
            operation_id: crypto.randomUUID(),
            entity_id: id,
            observed_version: null,
            after: null,
            changes: Object.fromEntries(
              Object.entries(campos).map(([chave, next]) => [chave, { next }]),
            ),
            created_at: new Date().toISOString(),
          },
        });
        expect((await resposta.json()).receipt.result, command).toBe("applied");
        return id;
      }

      const projeto = await criar("criarProjeto", { name: "Aurora" });
      const caderno = await criar("criarCaderno", { name: "Aurora" });
      await criar("criarNota", {
        title: "Tipografia do litoral",
        content: documentoDoTexto("Pesquisar os letreiros da orla."),
        notebook_id: null,
      });
      await criar("criarNota", {
        title: "Planta da sala de leitura",
        content: documentoDoTexto("Desenhar o lugar das estantes."),
        notebook_id: null,
      });
      const titulo = "Caderno de referências";
      const nota = await criar("criarNota", {
        title: titulo,
        notebook_id: caderno,
        content: escreverDocumento([
          {
            type: "paragraph",
            content: [
              {
                text: "A cor do papel muda quando a capa sai da tela. Quero comparar duas provas na luz da janela, com a mesma tinta e em horários diferentes.",
              },
            ],
          },
          { type: "heading", level: 2, content: [{ text: "Para o próximo encontro" }] },
          {
            type: "paragraph",
            content: [
              {
                text: "O vermelho deve acompanhar o fio da costura. A lombada fica sem texto nesta primeira tiragem.",
              },
            ],
          },
        ]),
      });
      await criar("vincularRegistro", { project: projeto, kind: "nota", target: nota });
      await page.reload();
      await expect(page.locator(".notas-cartao")).toHaveCount(3);
      await cartaoDaNota(page, titulo).click();
      await expect(texto(page)).toContainText("A cor do papel");
      await expect(
        page.getByRole("region", { name: "Projetos" }).getByRole("link", { name: "Aurora" }),
      ).toBeVisible();
      await capturar(page, "aberta");
      await page.getByRole("button", { name: "Nova nota", exact: true }).click();
      await expect(page.getByRole("textbox", { name: "Título" })).toBeFocused();
      await expect(texto(page)).toHaveText("");
      await capturar(page, "nova");
    } finally {
      await contexto.close();
    }
  } finally {
    await servico.parar();
  }
});
