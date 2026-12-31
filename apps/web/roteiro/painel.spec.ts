/** Os cenários de MC01-01. Rodam iguais nas duas cascas; o que depende de uma delas diz qual. */
import { diaCivilDe, fuso, instante, somarDias } from "@app/base/tempo";
import type { Locator, Page } from "@playwright/test";
import { auditarPagina } from "../e2e/auditoria.ts";
import { ENDERECOS } from "../telas/enderecos.ts";
import { acompanharPedidosDaApi, type Casca, criarConta, entrar, expect, test } from "./casca.ts";

const TITULO = "Enviar a proposta para a Ana";

const bloco = (page: Page) =>
  page.locator("section", { has: page.getByRole("heading", { name: "Tarefas de hoje" }) });
const linhas = (page: Page) => bloco(page).getByRole("listitem");
const caixa = (page: Page, titulo = TITULO) => bloco(page).getByRole("checkbox", { name: titulo });
const adicionar = (page: Page) => page.getByRole("button", { name: "Adicionar tarefa" }).first();
const campo = (janela: Locator) => janela.getByLabel("O que você precisa fazer?");
const prazo = (janela: Locator) => janela.getByLabel("Prazo");
const salvar = (janela: Locator) => janela.getByRole("button", { name: "Salvar tarefa" }).click();
const salva = (page: Page) => page.getByRole("dialog", { name: "Tarefa salva" });
const voltar = async (page: Page) => {
  await page.getByRole("button", { name: "Voltar ao painel" }).click();
  await expect(salva(page)).toBeHidden();
};

async function abrirJanela(page: Page) {
  await adicionar(page).click();
  return page.getByRole("dialog", { name: "Nova tarefa" });
}

async function criar(page: Page, titulo = TITULO, escolha = "hoje") {
  const janela = await abrirJanela(page);
  await campo(janela).fill(titulo);
  await prazo(janela).selectOption(escolha);
  await salvar(janela);
  await expect(salva(page)).toBeVisible();
  await voltar(page);
}

/** Os corpos enviados à API, na ordem. Só há o que ver na casca do Next. */
function envios(page: Page) {
  const corpos: { operation_id: string; entity_id: string; command: string }[] = [];
  page.on("request", (pedido) => {
    if (pedido.url().endsWith("/api/v1/comandos")) corpos.push(pedido.postDataJSON());
  });
  return corpos;
}

test("uma tarefa para hoje aparece depois de salvar e depois de recarregar", async ({
  page,
  app,
}) => {
  await app.abrir();
  await expect(bloco(page).getByText("Nenhuma tarefa para hoje.")).toBeVisible();

  const janela = await abrirJanela(page);
  await campo(janela).fill(TITULO);
  await salvar(janela);
  await expect(salva(page)).toContainText(`${TITULO} · Hoje`);
  await voltar(page);

  for (const _vez of ["depois de salvar", "depois de recarregar"]) {
    await expect(linhas(page)).toHaveCount(1);
    await expect(linhas(page)).toContainText(TITULO);
    await expect(linhas(page)).toContainText("Hoje");
    await expect(bloco(page)).toContainText("0 de 1 concluída");
    await page.reload();
  }
});

test("amanhã e sem data são confirmadas com o prazo e ficam fora de hoje", async ({
  page,
  app,
}) => {
  await app.abrir();
  for (const [escolha, rotulo] of [
    ["amanha", "Amanhã"],
    ["sem_data", "Sem data"],
  ] as const) {
    const janela = await abrirJanela(page);
    await campo(janela).fill(TITULO);
    await prazo(janela).selectOption(escolha);
    await salvar(janela);
    await expect(salva(page)).toContainText(`${TITULO} · ${rotulo}`);
    await voltar(page);
  }

  await page.reload();
  await expect(bloco(page).getByText("Nenhuma tarefa para hoje.")).toBeVisible();
  await expect(linhas(page)).toHaveCount(0);
});

test("a de ontem em aberto vem antes, com a palavra Atrasada", async ({ page, app }) => {
  await app.abrir();
  await criar(page);
  await app.tarefaDeOntem("Pagar o condomínio");
  await page.reload();

  await expect(linhas(page)).toHaveCount(2);
  await expect(linhas(page).first()).toContainText("Pagar o condomínio");
  await expect(linhas(page).first()).toContainText("Atrasada");
  await expect(linhas(page).last()).toContainText("Hoje");
  await expect(bloco(page)).toContainText("0 de 2 concluídas");
});

test("concluir e reabrir mudam a situação e continuam certos ao recarregar", async ({
  page,
  app,
}) => {
  await app.abrir();
  await criar(page);

  await app.enviando(() => caixa(page).click());
  for (const _vez of ["na tela", "recarregada"]) {
    await expect(caixa(page)).toBeChecked();
    // Quadro 3-261: a concluída troca o prazo por "Feita".
    await expect(linhas(page)).toContainText("Feita");
    await expect(linhas(page)).not.toContainText("Hoje");
    await expect(bloco(page)).toContainText("1 de 1 concluída");
    await expect(page.getByRole("progressbar", { name: "1 de 1 concluída" })).toBeVisible();
    await page.reload();
  }

  await app.enviando(() => caixa(page).click());
  for (const _vez of ["na tela", "recarregada"]) {
    await expect(caixa(page)).not.toBeChecked();
    await expect(linhas(page)).toContainText("Hoje");
    await expect(bloco(page)).toContainText("0 de 1 concluída");
    await page.reload();
  }
});

test("a atrasada concluída hoje fica no lugar, e reabrir a devolve como Atrasada", async ({
  page,
  app,
}) => {
  await app.abrir();
  await criar(page);
  await app.tarefaDeOntem("Pagar o condomínio");
  await page.reload();
  const marcada = caixa(page, "Pagar o condomínio");

  await marcada.focus();
  await app.enviando(() => page.keyboard.press("Space"));
  for (const _vez of ["na tela", "recarregada"]) {
    await expect(linhas(page).first()).toContainText("Pagar o condomínio");
    await expect(linhas(page).first()).toContainText("Feita");
    await expect(marcada).toBeChecked();
    await expect(bloco(page)).toContainText("1 de 2 concluídas");
    await expect(page.getByRole("progressbar", { name: "1 de 2 concluídas" })).toBeVisible();
    await page.reload();
  }

  await app.enviando(() => marcada.click());
  await page.reload();
  await expect(linhas(page).first()).toContainText("Atrasada");
  await expect(marcada).not.toBeChecked();
  await expect(bloco(page)).toContainText("0 de 2 concluídas");
});

test("título vazio ou longo é recusado no campo, sem perder o que foi escrito", async ({
  page,
  app,
}) => {
  await app.abrir();
  const janela = await abrirJanela(page);
  await prazo(janela).selectOption("amanha");

  for (const [texto, motivo] of [
    ["   ", "O título não pode ficar em branco."],
    ["a".repeat(201), "O título pode ter até 200 caracteres."],
  ] as const) {
    await campo(janela).fill(texto);
    await salvar(janela);
    await expect(janela.getByRole("alert")).toHaveText(motivo);
    await expect(campo(janela)).toHaveAttribute("aria-invalid", "true");
    await expect(campo(janela)).toBeFocused();
    await expect(campo(janela)).toHaveValue(texto);
    await expect(prazo(janela)).toHaveValue("amanha");
  }
});

test("clique duplo em Salvar cria uma tarefa", async ({ page, app }) => {
  await app.abrir();
  const enviados = envios(page);
  const janela = await abrirJanela(page);
  await campo(janela).fill(TITULO);
  await janela.getByRole("button", { name: "Salvar tarefa" }).dblclick();
  await expect(salva(page)).toBeVisible();
  await page.reload();

  await expect(linhas(page)).toHaveCount(1);
  expect(enviados.length).toBeLessThanOrEqual(1);
});

test("com a rede caindo depois do envio, tentar de novo deixa uma tarefa", async ({
  page,
  app,
  casca,
}) => {
  await app.abrir();
  const enviados = envios(page);
  const janela = await abrirJanela(page);
  await campo(janela).fill(TITULO);
  await app.perderProximaResposta();
  await salvar(janela);

  await expect(janela.getByRole("alert")).toContainText("Sem resposta.");
  await expect(campo(janela)).toHaveValue(TITULO);
  await salvar(janela);
  await expect(salva(page)).toBeVisible();
  await voltar(page);
  await page.reload();

  await expect(linhas(page)).toHaveCount(1);
  if (casca === "next") {
    expect(enviados).toHaveLength(2);
    expect(enviados[1]).toEqual(enviados[0]);
  }
});

test("texto mudado depois de uma resposta perdida vira edição da mesma tarefa", async ({
  page,
  app,
}) => {
  await app.abrir();
  const janela = await abrirJanela(page);
  await campo(janela).fill(TITULO);
  await app.perderProximaResposta();
  await salvar(janela);
  await expect(janela.getByRole("alert")).toBeVisible();

  await campo(janela).fill("Enviar a proposta revisada");
  await salvar(janela);
  await expect(salva(page)).toContainText("Enviar a proposta revisada");
  await voltar(page);
  await page.reload();

  await expect(linhas(page)).toHaveCount(1);
  await expect(linhas(page)).toContainText("Enviar a proposta revisada");
});

test("resposta perdida ao concluir: a tela termina mostrando o que foi gravado", async ({
  page,
  app,
}) => {
  await app.abrir();
  await criar(page);

  await app.perderProximaResposta();
  await caixa(page).click();

  await expect(caixa(page)).toBeChecked();
  await expect(bloco(page).getByRole("alert")).toHaveCount(0);
  await page.reload();
  await expect(caixa(page)).toBeChecked();
});

test("concluir e recarregar na hora", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "Confere o envio HTTP que atravessa a recarga da página.");
  await app.abrir();
  await criar(page);
  const soltar = await app.segurarEnvio();
  const pedido = page.waitForRequest("**/api/v1/comandos");
  await caixa(page).click();
  const { entity_id } = (await pedido).postDataJSON();

  const inicio = Date.now();
  await soltar();
  await page.reload();
  await expect
    .poll(
      async () => {
        const resposta = await page.request.get("/api/v1/consultas/tarefasDeHoje", {
          headers: app.cabecalhos(),
        });
        if (!resposta.ok()) return resposta.status();
        const { data } = await resposta.json();
        return data.tarefas.find(({ id }: { id: string }) => id === entity_id)?.status;
      },
      { timeout: Math.max(1, 3000 - (Date.now() - inicio)) },
    )
    .toBe("done");
});

for (const trocar of [false, true]) {
  test(`um comando atrasado de A preserva a conta após ${trocar ? "a troca" : "a saída"}`, async ({
    page,
    app,
    casca,
  }) => {
    test.skip(casca !== "next", "Exercita o cookie e a conta da tela na API real.");
    const a = await criarConta();
    await entrar(page, a);
    const enviados = envios(page);
    await criar(page);
    const criacao = enviados[0];
    const soltar = await app.segurarEnvio();
    const pedido = page.waitForRequest("**/api/v1/comandos");
    await caixa(page).click();
    const comando = await pedido;
    expect(comando.headers()["x-app-account"]).toBe(a.titular);

    const origem = new URL(page.url()).origin;
    const saiu = await page.request.post("/api/sair", {
      headers: { origin: origem },
      form: { conta: a.titular },
      maxRedirects: 0,
    });
    expect(saiu.status()).toBe(303);

    const outra = trocar ? await criarConta() : null;
    if (outra) {
      const aba = await page.context().newPage();
      await entrar(aba, outra);
      const criada = await page.request.post("/api/v1/comandos", {
        headers: { origin: origem, "x-app-account": outra.titular },
        data: { ...criacao, operation_id: crypto.randomUUID() },
      });
      expect((await criada.json()).receipt.result).toBe("applied");
    }

    const resposta = page.waitForResponse((recebida) => recebida.request() === comando);
    await soltar();
    expect((await resposta).status()).toBe(401);
    const titular = outra?.titular ?? a.titular;
    const cabecalhos = { "x-app-account": titular };
    const sessao = await page.request.get("/api/v1/consultas/minhaConta", { headers: cabecalhos });
    expect(sessao.status()).toBe(outra ? 200 : 401);

    if (outra) {
      // Mesmo com o cookie de B e um identificador válido em B, o envelope de A é recusado.
      const repetida = await page.request.post("/api/v1/comandos", {
        headers: { origin: origem, "x-app-account": a.titular },
        data: comando.postDataJSON(),
      });
      expect(repetida.status()).toBe(401);
      const detalhe = await page.request.get(
        `/api/v1/consultas/detalheDaTarefa?id=${criacao?.entity_id}`,
        { headers: cabecalhos },
      );
      expect((await detalhe.json()).data.status).toBe("open");
    }
  });
}

test.describe("cliques enquanto a resposta não chega", () => {
  test("vale a última intenção, um comando de cada vez", async ({ page, app, casca }) => {
    await app.abrir();
    await criar(page);
    const enviados = envios(page);
    const soltar = await app.segurarEnvio();

    await caixa(page).click();
    await expect(caixa(page)).toBeChecked();
    await caixa(page).click();
    await expect(caixa(page), "no segundo clique").not.toBeChecked();
    await expect(bloco(page)).toContainText("0 de 1 concluída");
    if (casca === "next") expect(enviados).toHaveLength(1);
    const reaberta =
      casca === "next"
        ? page.waitForResponse(
            (resposta) =>
              resposta.url().endsWith("/api/v1/comandos") &&
              resposta.request().postDataJSON().command === "reabrirTarefa",
          )
        : null;
    await soltar();

    // O segundo só sai depois do primeiro, sobre a versão que ele devolveu.
    if (casca === "next") {
      await expect.poll(() => enviados.length).toBe(2);
      expect(enviados.map((envio) => envio.command)).toEqual(["concluirTarefa", "reabrirTarefa"]);
      expect(enviados[1]).toMatchObject({ observed_version: 2 });
    }
    // A tela já mostra a vontade: recarregar antes do recibo pode cortar o segundo comando.
    if (reaberta) expect((await (await reaberta).json()).receipt.result).toBe("applied");
    await expect(caixa(page), "com o serviço respondendo").not.toBeChecked();
    await expect(bloco(page).getByRole("alert")).toHaveCount(0);
    await page.reload();
    await expect(caixa(page), "depois de recarregar").not.toBeChecked();
  });

  test("intenção que voltou ao que já foi enviado não manda outro comando", async ({
    page,
    app,
    casca,
  }) => {
    await app.abrir();
    await criar(page);
    const enviados = envios(page);
    const soltar = await app.segurarEnvio();

    for (const _clique of ["concluir", "reabrir", "concluir"]) await caixa(page).click();
    if (casca === "next") await app.enviando(soltar);
    else await soltar();

    await expect(caixa(page)).toBeChecked();
    await page.reload();
    await expect(caixa(page)).toBeChecked();
    if (casca === "next") expect(enviados).toHaveLength(1);
  });

  test("se o primeiro não chega, a tela volta ao que o serviço tem e diz", async ({
    page,
    app,
    casca,
  }) => {
    await app.abrir();
    await criar(page);
    const enviados = envios(page);
    const soltar = await app.segurarEnvio();

    await caixa(page).click();
    await caixa(page).click();
    await caixa(page).click();
    await soltar("sem_chegar");

    await expect(bloco(page).getByRole("alert")).toContainText("Não foi possível concluir.");
    await expect(caixa(page)).not.toBeChecked();
    if (casca === "next") expect(enviados).toHaveLength(1);
  });

  test("se só a resposta do primeiro se perde, o segundo não sai e a tela diz", async ({
    page,
    app,
    casca,
  }) => {
    await app.abrir();
    await criar(page);
    const enviados = envios(page);
    const soltar = await app.segurarEnvio();

    await caixa(page).click();
    await caixa(page).click();
    await soltar("sem_resposta");

    // Foi gravado como concluída; a reabertura pedida depois não aconteceu.
    await expect(bloco(page).getByRole("alert")).toContainText("Não foi possível reabrir.");
    await expect(caixa(page)).toBeChecked();
    if (casca === "next") expect(enviados).toHaveLength(1);
  });
});

test("abre e fecha pelo teclado, com o foco no campo e de volta em quem abriu", async ({
  page,
  app,
}) => {
  await app.abrir();
  await adicionar(page).focus();
  await page.keyboard.press("Enter");
  const janela = page.getByRole("dialog", { name: "Nova tarefa" });
  await expect(campo(janela)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(janela).toBeHidden();
  await expect(adicionar(page)).toBeFocused();

  // Aberta pelo botão do bloco vazio, que deixa de existir com a primeira tarefa.
  await bloco(page).getByText("Adicionar tarefa").press("Enter");
  await campo(janela).fill(TITULO);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Voltar ao painel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(salva(page)).toBeHidden();
  await expect(adicionar(page)).toBeFocused();
});

test("confirmação fechada no mesmo instante ainda devolve o foco a um botão na tela", async ({
  page,
  app,
}) => {
  await app.abrir();
  // Fecha assim que o botão ganha o foco, antes de o bloco acabar de se redesenhar.
  await page.evaluate(() => {
    document.addEventListener("focusin", (evento) => {
      const alvo = evento.target as HTMLElement;
      if (alvo.textContent === "Voltar ao painel") alvo.click();
    });
  });

  await bloco(page).getByText("Adicionar tarefa").click();
  const janela = page.getByRole("dialog", { name: "Nova tarefa" });
  await campo(janela).fill(TITULO);
  await salvar(janela);

  await expect(linhas(page)).toHaveCount(1);
  await expect(salva(page)).toBeHidden();
  await expect(adicionar(page)).toBeFocused();
});

// A escala de entrada altera getBoundingClientRect, mas não o recuo em CSS.
async function waitForDialogLayout(dialog: Locator) {
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveCSS("transform", "none");
}

test("a ação da confirmação segue o quadro", async ({ page, app }) => {
  await app.abrir();
  const janela = await abrirJanela(page);
  await campo(janela).fill(TITULO);
  await salvar(janela);
  const acao = page.getByRole("button", { name: "Voltar ao painel" });
  await expect(acao).toBeVisible();

  await waitForDialogLayout(salva(page));
  // Quadro 11-74: ação de 450×54, check de 19 a 12, texto a 44 e seta de 17 a 416.
  const medido = await acao.evaluate((botao) => {
    const caixa = botao.getBoundingClientRect();
    const desde = (x: number) => Math.round(x - caixa.left);
    const icones = [...botao.querySelectorAll("svg")].map((icone) => {
      const lugar = icone.getBoundingClientRect();
      return [desde(lugar.left), Math.round(lugar.width), getComputedStyle(icone).color];
    });
    const texto = [...botao.childNodes].find((no) => no.textContent === "Voltar ao painel");
    const trecho = document.createRange();
    if (texto) trecho.selectNodeContents(texto);
    const estilo = getComputedStyle(botao);
    const token = (nome: string) => {
      const amostra = document.createElement("span");
      amostra.style.color = `var(${nome})`;
      botao.append(amostra);
      const cor = getComputedStyle(amostra).color;
      amostra.remove();
      return cor;
    };
    return {
      tamanho: [Math.round(caixa.width), Math.round(caixa.height)],
      icones,
      texto: desde(trecho.getBoundingClientRect().left),
      fonte: `${estilo.fontWeight} ${estilo.fontSize}/${estilo.lineHeight}`,
      fundo: estilo.backgroundColor,
      cor: estilo.color,
      confirmado: token("--mc-estado-confirmado"),
      discreto: token("--mc-texto-discreto"),
    };
  });
  expect(medido).toMatchObject({
    tamanho: [450, 54],
    icones: [
      [12, 19, medido.confirmado],
      [416, 17, medido.discreto],
    ],
    texto: 44,
    // A ação mantém a caixa do quadro e usa a escala de controles de Papel e anil.
    fonte: "600 14px/20px",
    fundo: "rgba(0, 0, 0, 0)",
    cor: medido.confirmado,
  });
});

test("título comprido sem espaço quebra dentro da confirmação", async ({ page, app }) => {
  await app.abrir();
  const janela = await abrirJanela(page);
  await campo(janela).fill("a".repeat(200));
  await salvar(janela);

  const confirmacao = salva(page);
  await waitForDialogLayout(confirmacao);
  expect((await confirmacao.boundingBox())?.width).toBe(484);
  const resumo = confirmacao.locator("p");
  expect(await resumo.evaluate((p) => p.scrollWidth - p.clientWidth)).toBe(0);
});

test("a linha de contexto da janela tem só o intervalo de 13", async ({ page, app }) => {
  await app.abrir();
  const janela = await abrirJanela(page);

  await waitForDialogLayout(janela);
  // Quadro 6-184: o texto do prazo começa em 28, com o campo, e o ponto fica a 13 de cada lado.
  const medido = await janela.evaluate((dialogo) => {
    const esquerda = dialogo.getBoundingClientRect().left;
    const [prazo, ponto, origem] = [
      ...(dialogo.querySelector(".tarefa-contexto")?.children ?? []),
    ].map((parte) => parte.getBoundingClientRect());
    const select = dialogo.querySelector("select");
    const recuo = select ? Number.parseFloat(getComputedStyle(select).paddingLeft) : 0;
    if (!prazo || !ponto || !origem) return null;
    return {
      texto: Math.round((select?.getBoundingClientRect().left ?? 0) + recuo - esquerda),
      antesDoPonto: Math.round(ponto.left - prazo.right),
      depoisDoPonto: Math.round(origem.left - ponto.right),
    };
  });
  expect(medido).toEqual({ texto: 28, antesDoPonto: 13, depoisDoPonto: 13 });
});

/** As medidas da linha, contadas do canto do bloco, como no quadro. */
const medirLinhas = (page: Page) =>
  bloco(page).evaluate((elemento) => {
    const origem = elemento.getBoundingClientRect();
    const [primeira, segunda] = [...elemento.querySelectorAll("li")];
    const retangulo = (seletor: string) => {
      const r = primeira?.querySelector(seletor)?.getBoundingClientRect();
      if (!r) return null;
      return {
        x: Math.round(r.left - origem.left),
        y: Math.round(r.top - origem.top),
        largura: Math.round(r.width),
        altura: Math.round(r.height),
      };
    };
    const caixa = retangulo("input");
    const titulo = retangulo(".item-lista-titulo");
    return {
      caixa,
      vao: caixa && titulo ? titulo.x - (caixa.x + caixa.largura) : null,
      tituloX: titulo?.x,
      alvo: retangulo("label"),
      marca: retangulo(".selecao-check")?.largura,
      divisor: segunda ? Math.round(segunda.getBoundingClientRect().top - origem.top) : null,
    };
  });

test("a linha compacta tem as medidas do quadro", async ({ page, app }) => {
  await app.abrir();
  await criar(page, "Primeira");
  await criar(page, "Segunda");
  await caixa(page, "Primeira").click();
  await expect(caixa(page, "Primeira")).toBeChecked();

  // Sem moldura no panorama, a origem recua 22 px e o cabeçalho fica 10 px mais baixo.
  expect(await medirLinhas(page)).toEqual({
    caixa: { x: 1, y: 72, largura: 19, altura: 19 },
    vao: 12,
    tituloX: 32,
    alvo: { x: -8, y: 60, largura: 38, altura: 42 },
    marca: 13,
    divisor: 106,
  });
});

test("o alvo da caixa não cobre o título nem a linha vizinha", async ({ page, app }) => {
  await app.abrir();
  await criar(page, "Primeira");
  await criar(page, "Segunda");
  const linha = linhas(page).first();
  const marcada = caixa(page, "Primeira");

  async function medirAlvos() {
    await linha.scrollIntoViewIfNeeded();
    const alvo = await linha.locator("label").boundingBox();
    const titulo = await linha.locator(".item-lista-titulo").boundingBox();
    if (!alvo || !titulo) throw new Error("linha sem alvo ou sem título");
    return { alvo, titulo, meio: alvo.y + alvo.height / 2 };
  }

  // Com ações registradas, o título leva à folha da tarefa. Cada clique começa no Painel.
  const abreDetalhes =
    (await linha.getByRole("button", { name: "Primeira", exact: true }).count()) === 1;
  for (const altura of ["titulo", "caixa"] as const) {
    const { titulo, meio } = await medirAlvos();
    await page.mouse.click(
      titulo.x + 0.5,
      altura === "titulo" ? titulo.y + titulo.height / 2 : meio,
    );
    if (abreDetalhes) {
      const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
      await expect(detalhe.getByLabel("Título", { exact: true })).toHaveValue("Primeira");
      await detalhe.getByRole("button", { name: "Fechar", exact: true }).click();
      await expect(detalhe).toHaveCount(0);
      await page.getByRole("link", { name: "Painel", exact: true }).click();
    }
    await expect(marcada).not.toBeChecked();
  }

  const { alvo, meio } = await medirAlvos();

  // Dentro, junto de cada borda do alvo, o clique marca e desmarca.
  await page.mouse.click(alvo.x + alvo.width - 1, meio);
  await expect(marcada).toBeChecked();
  await page.mouse.click(alvo.x + 1, meio);
  await expect(marcada).not.toBeChecked();
  await page.mouse.click(alvo.x + alvo.width / 2, alvo.y + alvo.height - 1);
  await expect(marcada).toBeChecked();
  await expect(caixa(page, "Segunda")).not.toBeChecked();

  const vizinha = await linhas(page).nth(1).boundingBox();
  expect(alvo.y + alvo.height).toBeLessThanOrEqual(vizinha?.y ?? 0);
});

test("o foco da caixa aparece inteiro, e o título comprido é cortado", async ({
  page,
  app,
  browserName,
}) => {
  await app.abrir();
  await criar(page, "Uma tarefa de título muito comprido ".repeat(5).trim());
  // O foco volta ao botão no mesmo instante do fechar, mas o evento de fechar chega um quadro
  // depois e o devolve de novo: um Tab dado nesse intervalo é desfeito. A janela só sai da
  // página depois de o evento ser tratado.
  await expect(page.locator("dialog")).toHaveCount(0);
  await adicionar(page).focus();
  // O WebKit só leva o Tab a caixas de marcar com a tecla Opção, como o Safari de fábrica.
  await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  const marcada = linhas(page).locator("input");
  await expect(marcada).toBeFocused();

  const foco = await marcada.evaluate((input) => {
    const estilo = getComputedStyle(input);
    const fora = Number.parseFloat(estilo.outlineWidth) + Number.parseFloat(estilo.outlineOffset);
    const cortam: string[] = [];
    for (let no = input.parentElement; no && no !== document.body; no = no.parentElement) {
      if (getComputedStyle(no).overflow !== "visible") cortam.push(no.className);
    }
    const sobra =
      input.getBoundingClientRect().left -
      fora -
      (input.closest("section")?.getBoundingClientRect().left ?? 0);
    return { traco: estilo.outlineStyle, fora, sobra: Math.round(sobra), cortam };
  });
  // O anel entra 3 px na margem do bloco aberto. Continua inteiro dentro da página.
  expect(foco).toEqual({ traco: "solid", fora: 4, sobra: -3, cortam: [] });
  expect((await marcada.boundingBox())?.x).toBeGreaterThanOrEqual(foco.fora);

  const corte = await linhas(page).evaluate((linha) => {
    const titulo = linha.querySelector(".item-lista-titulo") as HTMLElement;
    const detalhe = linha.querySelector(".item-lista-detalhe")?.getBoundingClientRect();
    return {
      cortado: titulo.scrollWidth > titulo.clientWidth,
      reticencias: getComputedStyle(titulo).textOverflow,
      antesDoDetalhe: titulo.getBoundingClientRect().right <= (detalhe?.left ?? 0),
    };
  });
  expect(corte).toEqual({ cortado: true, reticencias: "ellipsis", antesDoDetalhe: true });
});

test("sem coluna de vínculo na lista, o título usa a largura em tela estreita", async ({
  page,
  app,
}) => {
  await app.abrir();
  await criar(page, "Pagar o condomínio");
  await page.setViewportSize({ width: 390, height: 844 });

  const cortado = await linhas(page)
    .locator(".item-lista-titulo")
    .evaluate((titulo) => titulo.scrollWidth > titulo.clientWidth);
  expect(cortado).toBe(false);
});

test("cancelar uma janela aberta por clique deixa o foco num botão de adicionar", async ({
  page,
  app,
}) => {
  await app.abrir();
  for (const abrir of [adicionar(page), bloco(page).getByText("Adicionar tarefa")]) {
    await abrir.click();
    const janela = page.getByRole("dialog", { name: "Nova tarefa" });
    await janela.getByRole("button", { name: "Cancelar" }).click();
    await expect(janela).toBeHidden();
    await expect(page.locator(":focus")).toHaveAccessibleName("Adicionar tarefa");
  }
});

for (const saida of ["Cancelar", "Esc", "Voltar do navegador"] as const) {
  test(`${saida} devolve o foco ao botão que abriu a janela`, async ({ page, app }) => {
    await app.abrir();
    const endereco = page.url();
    const janela = page.getByRole("dialog", { name: "Nova tarefa" });
    const botoes = [adicionar(page), bloco(page).getByText("Adicionar tarefa", { exact: true })];

    for (const abrir of botoes) {
      for (const entrada of ["clique", "teclado"] as const) {
        if (entrada === "clique") await abrir.click();
        else {
          await abrir.focus();
          await page.keyboard.press("Enter");
        }
        await expect(campo(janela)).toBeFocused();

        if (saida === "Esc") await page.keyboard.press("Escape");
        else if (saida === "Voltar do navegador") await page.goBack();
        else if (entrada === "clique")
          await janela.getByRole("button", { name: "Cancelar" }).click();
        else await janela.getByRole("button", { name: "Cancelar" }).press("Enter");

        await expect(page.locator("dialog")).toHaveCount(0);
        await expect(abrir).toBeFocused();
        await expect(page).toHaveURL(endereco);
      }
    }
  });
}

test("quem clica em adicionar e digita uma frase com espaços não perde o texto", async ({
  page,
  app,
}) => {
  await app.abrir();
  await adicionar(page).click();
  const janela = page.getByRole("dialog", { name: "Nova tarefa" });
  await expect(janela).toBeVisible();

  // Sem tocar em nada: as teclas vão para onde a janela pôs o foco.
  await page.keyboard.type(TITULO);
  await expect(campo(janela)).toHaveValue(TITULO);
  await salvar(janela);
  await expect(salva(page)).toContainText(`${TITULO} · Hoje`);
  await voltar(page);
  await page.reload();

  await expect(linhas(page)).toContainText(TITULO);
});

for (const tema of ["light", "dark"] as const) {
  test(`contraste, foco e movimento passam na auditoria (tema ${tema})`, async ({ page, app }) => {
    await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
    await app.abrir();
    // Depois de uma tecla, o foco dado por código também é desenhado.
    const auditar = async (raiz: string) => {
      await page.keyboard.press("Tab");
      expect(await auditarPagina(page, raiz), raiz).toEqual([]);
    };
    await expect(bloco(page)).toContainText("Nenhuma tarefa para hoje.");
    await auditar("main");

    await app.tarefaDeOntem("Pagar o condomínio");
    await page.reload();
    await criar(page);
    await app.enviando(() => caixa(page).click());
    await auditar("main");

    const janela = await abrirJanela(page);
    await salvar(janela);
    await auditar("dialog[open]");
    await campo(janela).fill(TITULO);
    await salvar(janela);
    await expect(salva(page)).toBeVisible();
    await auditar("dialog[open]");
  });
}

test.describe("só no Next: a entrada", () => {
  test.skip(({ casca }) => casca !== "next", "A entrada é da casca web.");

  for (const tema of ["light", "dark"] as const) {
    test(`a entrada passa na auditoria (tema ${tema})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
      await page.goto("/entrar");
      await page.getByRole("button", { name: "Entrar" }).click();
      await page.keyboard.press("Tab");
      expect(await auditarPagina(page, "main")).toEqual([]);
    });
  }
});

test.describe("navegador em outro fuso", () => {
  // Vinte e seis horas à frente da conta: o dia do computador nunca é o dela.
  test.use({ timezoneId: "Pacific/Kiritimati" });

  test("hoje e amanhã seguem o fuso da conta", async ({ page, app }) => {
    await app.abrir("Etc/GMT+12");
    const daConta = diaCivilDe(instante(new Date().toISOString()), fuso("Etc/GMT+12"));
    const amanha = new Intl.DateTimeFormat("pt-BR", {
      timeZone: "UTC",
      day: "numeric",
      month: "long",
    }).format(new Date(`${somarDias(daConta, 1)}T00:00:00Z`));

    const janela = await abrirJanela(page);
    await expect(prazo(janela).locator("option[value=amanha]")).toHaveText(`Amanhã, ${amanha}`);
    await campo(janela).fill(TITULO);
    await salvar(janela);
    await voltar(page);
    await page.reload();

    await expect(linhas(page)).toContainText("Hoje");
    await expect(linhas(page)).not.toContainText("Atrasada");
  });
});

test.describe("virada do dia com o navegador em outro fuso", () => {
  test.use({ timezoneId: "Pacific/Kiritimati" });
  test.skip(({ casca }) => casca !== "memoria", "Precisa mandar no relógio.");

  test("a atrasada concluída sai quando o dia da conta vira", async ({ page, app }) => {
    // 23h59 de 16 de março em São Paulo.
    await page.clock.setFixedTime(new Date("2026-03-17T02:59:00Z"));
    await app.abrir("America/Sao_Paulo");
    await app.tarefaDeOntem("Pagar o condomínio");
    await page.reload();
    await caixa(page, "Pagar o condomínio").click();
    await page.reload();
    await expect(linhas(page)).toContainText("Feita");

    await page.clock.setFixedTime(new Date("2026-03-17T03:01:00Z"));
    await page.reload();

    await expect(bloco(page).getByText("Nenhuma tarefa para hoje.")).toBeVisible();
  });
});

test.describe("o Painel aberto vira o dia sozinho", () => {
  test.skip(({ casca }) => casca !== "memoria", "Precisa mandar no relógio.");
  // Dois minutos antes da meia-noite de 16 para 17 de março, em São Paulo.
  const ANTES = new Date("2026-03-17T02:58:00Z");
  const consultas = (page: Page) => page.evaluate(() => ({ ...window.memoria.consultasPorNome }));

  /** Uma de hoje em aberto e uma de ontem concluída agora. */
  async function painelComFeitaDeOntem(page: Page, app: Casca) {
    await app.tarefaDeOntem("Pagar o condomínio");
    await page.reload();
    await criar(page);
    await caixa(page, "Pagar o condomínio").click();
    await recarregada(page);
    await expect(linhas(page).first()).toContainText("Feita");
  }

  /** Recarregada, não sobra leitura no ar: só a virada pode redesenhar a tela. */
  async function recarregada(page: Page) {
    await page.reload();
    await expect(linhas(page).first()).toBeVisible();
  }

  test("sem trocar o foco: sai a concluída de ontem e a de hoje vira atrasada", async ({
    page,
    app,
  }) => {
    await page.clock.install({ time: ANTES });
    await app.abrir("America/Sao_Paulo");
    await painelComFeitaDeOntem(page, app);

    await page.clock.fastForward("03:00");

    await expect(linhas(page)).toHaveCount(1);
    await expect(linhas(page)).toContainText("Atrasada");
    await expect(caixa(page, "Pagar o condomínio")).toHaveCount(0);
  });

  test("na virada relê cada bloco uma vez; antes dela não consulta", async ({ page, app }) => {
    await page.clock.install({ time: new Date("2026-03-17T02:40:00Z") });
    await app.abrir("America/Sao_Paulo");
    await criar(page);
    await page.reload();
    await expect(linhas(page)).toContainText("Hoje");
    // Cada bloco lê uma vez, ao abrir e na virada.
    await expect(page.getByText("Nenhum hábito ainda.")).toBeVisible();
    await expect(page.getByRole("list", { name: "Dias da semana" })).toBeVisible();
    await expect(page.getByText("Qual é a próxima conta?")).toBeVisible();
    await expect(page.getByText("Carregando o orçamento…")).toHaveCount(0);
    const antes = await consultas(page);
    expect(antes.orcamentoDoMes).toBe(1);

    await page.clock.runFor("15:00");
    expect(await consultas(page)).toEqual(antes);

    await page.clock.runFor("10:00");
    await expect(linhas(page)).toContainText("Atrasada");
    expect(await consultas(page)).toEqual({
      ...antes,
      tarefasDeHoje: (antes.tarefasDeHoje ?? 0) + 1,
      rotinaDeHabitos: (antes.rotinaDeHabitos ?? 0) + 1,
      agendaDoPainel: (antes.agendaDoPainel ?? 0) + 1,
      tarefasDoSeuDia: (antes.tarefasDoSeuDia ?? 0) + 1,
      agendaDoSeuDia: (antes.agendaDoSeuDia ?? 0) + 1,
      // "Vence hoje" muda com o dia. O sino não entra: ele segue a hora do próximo aviso.
      contasDoPainel: (antes.contasDoPainel ?? 0) + 1,
      // O mês do orçamento sai do dia: na virada, lê uma vez. Metas não têm bloco no Painel.
      orcamentoDoMes: 2,
    });
  });

  test("computador que dormiu: o relógio saltou e o temporizador não", async ({ page, app }) => {
    await page.clock.install({ time: new Date("2026-03-17T01:00:00Z") });
    await app.abrir("America/Sao_Paulo");
    await criar(page);
    await recarregada(page);

    // Muda só a hora, como no repouso: nenhum temporizador dispara com o salto.
    await page.clock.setSystemTime(new Date("2026-03-17T10:00:00Z"));
    await page.clock.runFor("01:01");

    await expect(linhas(page)).toContainText("Atrasada");
  });

  test("sem resposta do serviço, a tela vira com o que tem e avisa", async ({ page, app }) => {
    await page.clock.install({ time: ANTES });
    await app.abrir("America/Sao_Paulo");
    await painelComFeitaDeOntem(page, app);
    await page.evaluate(() => {
      window.memoria.derrubarConsultas = true;
    });

    await page.clock.fastForward("03:00");

    await expect(linhas(page)).toHaveCount(1);
    await expect(linhas(page)).toContainText("Atrasada");
    const aviso = bloco(page)
      .getByRole("status")
      .filter({ hasText: "Não foi possível atualizar." });
    await expect(aviso).toBeVisible();

    await page.evaluate(() => {
      window.memoria.derrubarConsultas = false;
    });
    await aviso.getByRole("button", { name: "Tentar de novo", exact: true }).click();
    await expect(aviso).toHaveCount(0);
  });

  test("a janela aberta na virada guarda o texto e o foco", async ({ page, app }) => {
    await page.clock.install({ time: ANTES });
    await app.abrir("America/Sao_Paulo");
    const janela = await abrirJanela(page);
    await campo(janela).fill("Ligar para o contador");

    await page.clock.fastForward("03:00");

    await expect(prazo(janela).locator("option[value=amanha]")).toHaveText("Amanhã, 18 de março");
    await expect(campo(janela)).toHaveValue("Ligar para o contador");
    await expect(campo(janela)).toBeFocused();
  });

  // O dia em que o horário de verão começa tem 23 horas, e o em que acaba, 25.
  for (const [nome, partida, mesmoDia, ateVirar] of [
    ["de 23 horas", "2026-03-08T05:30:00Z", "22:00:00", "00:31:00"],
    ["de 25 horas", "2026-11-01T04:30:00Z", "24:00:00", "00:31:00"],
  ] as const) {
    test(`no dia ${nome}, vira à meia-noite do calendário`, async ({ page, app }) => {
      await page.clock.install({ time: new Date(partida) });
      await app.abrir("America/New_York");
      await criar(page);

      await page.clock.fastForward(mesmoDia);
      await page.clock.runFor("01:01");
      await expect(linhas(page)).toContainText("Hoje");

      await page.clock.fastForward(ateVirar);
      await expect(linhas(page)).toContainText("Atrasada");
    });
  }
});

test.describe("virada do dia com a janela aberta", () => {
  test.skip(({ casca }) => casca !== "memoria", "Precisa mandar no relógio.");
  // 23h59 de 16 de março e 0h01 do dia 17, em São Paulo.
  const ANTES = new Date("2026-03-17T02:59:00Z");
  const DEPOIS = new Date("2026-03-17T03:01:00Z");

  /** A pessoa volta para a aba sem recarregar. */
  const voltarParaAPagina = (page: Page) =>
    page.evaluate(() => window.dispatchEvent(new Event("focus")));

  test("hoje é o dia em que se salva, não o dia em que a janela abriu", async ({ page, app }) => {
    await page.clock.setFixedTime(ANTES);
    await app.abrir("America/Sao_Paulo");
    const janela = await abrirJanela(page);
    await campo(janela).fill(TITULO);

    await page.clock.setFixedTime(DEPOIS);
    await salvar(janela);
    await expect(salva(page)).toContainText(`${TITULO} · Hoje`);
    await voltar(page);

    await expect(linhas(page)).toContainText("Hoje");
    await expect(linhas(page)).not.toContainText("Atrasada");
  });

  test("amanhã conta a partir do dia do envio", async ({ page, app }) => {
    await page.clock.setFixedTime(ANTES);
    await app.abrir("America/Sao_Paulo");
    const janela = await abrirJanela(page);
    await campo(janela).fill(TITULO);
    await prazo(janela).selectOption("amanha");

    await page.clock.setFixedTime(DEPOIS);
    await salvar(janela);
    await expect(salva(page)).toContainText(`${TITULO} · Amanhã`);
    await voltar(page);
    await expect(linhas(page)).toHaveCount(0);

    // Gravado no dia 18: é nele que a tarefa aparece como de hoje.
    await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
    await voltarParaAPagina(page);
    await expect(linhas(page)).toContainText("Hoje");
  });

  test("reenviar depois da meia-noite não muda o dia, e a confirmação diz qual foi", async ({
    page,
    app,
  }) => {
    await page.clock.setFixedTime(ANTES);
    await app.abrir("America/Sao_Paulo");
    const janela = await abrirJanela(page);
    await campo(janela).fill(TITULO);
    await app.perderProximaResposta();
    await salvar(janela);
    await expect(janela.getByRole("alert")).toBeVisible();

    await page.clock.setFixedTime(DEPOIS);
    await salvar(janela);

    await expect(salva(page)).toContainText(`${TITULO} · 16 de março`);
    await voltar(page);
    await expect(linhas(page)).toHaveCount(1);
    await expect(linhas(page)).toContainText("Atrasada");
  });

  test("o bloco aberto vira o dia quando a página volta a ter o foco", async ({ page, app }) => {
    await page.clock.setFixedTime(ANTES);
    await app.abrir("America/Sao_Paulo");
    await criar(page);
    // Recarregada, não sobra leitura em andamento: só o foco pode trazer outra.
    await page.reload();
    await expect(linhas(page)).toContainText("Hoje");

    await page.clock.setFixedTime(DEPOIS);
    await voltarParaAPagina(page);

    await expect(linhas(page)).toContainText("Atrasada");
  });
});

test.describe("só em memória: relógio e estados de carga", () => {
  test.skip(({ casca }) => casca !== "memoria", "Precisa mandar no relógio e na leitura.");

  test("perto da meia-noite o dia vira no fuso da conta", async ({ page, app }) => {
    // 23h59 de 16 de março em São Paulo.
    await page.clock.setFixedTime(new Date("2026-03-17T02:59:00Z"));
    await app.abrir("America/Sao_Paulo");
    let janela = await abrirJanela(page);
    await expect(prazo(janela).locator("option[value=amanha]")).toHaveText("Amanhã, 17 de março");
    await campo(janela).fill(TITULO);
    await salvar(janela);
    await voltar(page);
    await expect(linhas(page)).toContainText("Hoje");

    await page.clock.setFixedTime(new Date("2026-03-17T03:01:00Z"));
    janela = await abrirJanela(page);
    await expect(prazo(janela).locator("option[value=amanha]")).toHaveText("Amanhã, 18 de março");
    await page.keyboard.press("Escape");

    await expect(linhas(page)).toContainText("Atrasada");
  });

  test("mostra que está carregando", async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem("atraso", "1500"));
    await page.goto(ENDERECOS.painel);

    // No Mac o perfil e as tarefas chegam juntos. Na web a ordem já veio com o HTML.
    if (test.info().project.name.startsWith("mac-"))
      await expect(page.locator(".painel").getByRole("status")).toHaveText("Carregando perfis…");
    else await expect(bloco(page).getByRole("status")).toContainText("Carregando tarefas…");
    await expect(bloco(page).getByText("Nenhuma tarefa para hoje.")).toBeVisible();
  });

  test("mostra o erro e carrega na nova tentativa", async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem("derrubar", "sim"));
    await page.goto(ENDERECOS.painel);

    await expect(bloco(page)).toContainText("Não foi possível carregar as tarefas.");
    await page.evaluate(() => {
      window.memoria.derrubarConsultas = false;
      window.memoria.atrasoDasConsultas = 1500;
    });
    await bloco(page).getByRole("button", { name: "Tentar de novo", exact: true }).click();
    await expect(bloco(page).getByRole("status")).toContainText("Carregando tarefas…");
    await expect(bloco(page).getByText("Nenhuma tarefa para hoje.")).toBeVisible();
  });
});

test.describe("só no Next: conta, sessão e serviço", () => {
  test.skip(({ casca }) => casca !== "next", "Precisa do serviço.");

  test("outra conta não vê a tarefa nem consultando pelo identificador", async ({
    page,
    app,
    browser,
  }) => {
    await app.abrir();
    const enviados = envios(page);
    await criar(page);
    const id = enviados[0]?.entity_id;
    const detalhe = `/api/v1/consultas/detalheDaTarefa?id=${id}`;
    const lida = await page.request.get(detalhe, { headers: app.cabecalhos() });
    expect(lida.status()).toBe(200);

    const outra = await browser.newContext({ baseURL: new URL(page.url()).origin });
    const daOutra = await outra.newPage();
    const acessoDaOutra = await criarConta();
    await entrar(daOutra, acessoDaOutra);

    await expect(bloco(daOutra).getByText("Nenhuma tarefa para hoje.")).toBeVisible();
    await expect(daOutra.getByText(TITULO)).toHaveCount(0);
    const negada = await daOutra.request.get(detalhe, {
      headers: { "x-app-account": acessoDaOutra.titular },
    });
    expect(negada.status()).toBe(404);
    await outra.close();
  });

  test("o envio que não chegou é reenviado com o mesmo identificador", async ({ page, app }) => {
    await app.abrir();
    await criar(page);
    const enviados = envios(page);
    await page.route("**/api/v1/comandos", (rota) => rota.abort("connectionfailed"), { times: 1 });

    await caixa(page).click();
    await expect(bloco(page).getByRole("alert")).toContainText("Não foi possível concluir.");
    await expect(caixa(page)).not.toBeChecked();
    await app.enviando(() => caixa(page).click());

    await expect(caixa(page)).toBeChecked();
    expect(enviados).toHaveLength(2);
    expect(enviados[1]).toEqual(enviados[0]);
  });

  test("a primeira pintura chega pronta, e a releitura que falha avisa sem apagar", async ({
    page,
    app,
  }) => {
    await app.abrir();
    await criar(page);
    await page.route("**/api/v1/consultas/**", (rota) => rota.abort("connectionfailed"));

    await page.reload();

    await expect(linhas(page)).toContainText(TITULO);
    // O retorno à aba pede uma atualização das leituras vencidas.
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(bloco(page)).toContainText("Não foi possível atualizar.");
    await page.unroute("**/api/v1/consultas/**");
    await bloco(page)
      .getByRole("status")
      .filter({ hasText: "Não foi possível atualizar." })
      .getByRole("button", { name: "Tentar de novo", exact: true })
      .click();
    await expect(bloco(page)).not.toContainText("Não foi possível atualizar.");
  });

  /** O que aparece por cima da tela pausada. */
  const pausa = (page: Page) =>
    page.getByRole("dialog").filter({ hasText: "A sessão acabou. Entre de novo para continuar." });

  test("sem sessão: salvar pausa a tela, e o texto volta depois da entrada", async ({
    page,
    app,
    context,
  }) => {
    const pedidos = acompanharPedidosDaApi(page);
    await app.abrir();
    const cookies = await context.cookies();
    const janela = await abrirJanela(page);
    await campo(janela).fill(TITULO);
    await pedidos.aguardar();
    pedidos.encerrar();
    await expect(pausa(page)).toHaveCount(0);
    await context.clearCookies();
    await salvar(janela);

    await expect(pausa(page)).toBeVisible();
    await expect(campo(janela)).toBeHidden();

    // A sessão da mesma conta volta, como depois de entrar em outra aba.
    await context.addCookies(cookies);
    await voltarPara(page);
    await expect(campo(janela)).toHaveValue(TITULO);
    await expect(janela.getByRole("alert")).toHaveText("Entre de novo para continuar.");
  });

  test("sessão vencida durante a abertura preserva o texto já escrito", async ({
    page,
    app,
    context,
  }) => {
    const consulta = "**/api/v1/consultas/tarefasDoSeuDia**";
    const iniciada = Promise.withResolvers<void>();
    const liberar = Promise.withResolvers<void>();
    const pedidos = acompanharPedidosDaApi(page);
    await page.route(
      consulta,
      async (rota) => {
        pedidos.ignorar(rota.request());
        iniciada.resolve();
        await liberar.promise;
        await rota.continue();
      },
      { times: 1 },
    );
    try {
      await app.abrir();
      await iniciada.promise;
      const cookies = await context.cookies();
      const janela = await abrirJanela(page);
      await campo(janela).fill(TITULO);
      await pedidos.aguardar();
      await expect(pausa(page)).toHaveCount(0);
      const recusada = page.waitForResponse(consulta);
      await context.clearCookies();
      liberar.resolve();
      expect((await recusada).status()).toBe(401);
      await expect(pausa(page)).toBeVisible();
      await expect(campo(janela)).toBeHidden();
      await context.addCookies(cookies);
      await voltarPara(page);
      await expect(pausa(page)).toHaveCount(0);
      await expect(campo(janela)).toHaveValue(TITULO);
    } finally {
      liberar.resolve();
      pedidos.encerrar();
      await page.unroute(consulta);
    }
  });

  /** A pessoa volta para a aba: a tela lê de novo. */
  async function voltarPara(aba: Page) {
    const lida = aba.waitForResponse("**/api/v1/consultas/**");
    await aba.bringToFront();
    // Como o navegador faz: o aviso nasce no documento e sobe até a janela.
    await aba.evaluate(() =>
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
    );
    await lida;
  }

  test("o rascunho de uma conta não é gravado na que entrou em outra aba", async ({
    page,
    app,
    context,
  }) => {
    await app.abrir();
    const janela = await abrirJanela(page);
    await campo(janela).fill(TITULO);

    // Outra aba do mesmo navegador entra como outra pessoa: o cookie é um só.
    const outraAba = await context.newPage();
    await entrar(outraAba, await criarConta());
    await voltarPara(page);

    await expect(pausa(page)).toBeVisible();
    await expect(campo(janela)).toBeHidden();
    await outraAba.reload();
    await expect(bloco(outraAba)).toContainText("Nenhuma tarefa para hoje.");
  });

  test("a aba de uma conta não mostra os dados da que entrou depois", async ({
    page,
    app,
    context,
  }) => {
    await app.abrir();
    const outraAba = await context.newPage();
    await entrar(outraAba, await criarConta());
    await criar(outraAba, "Assunto da outra conta");

    await page.bringToFront();
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));

    await expect(pausa(page)).toBeVisible();
    await expect(bloco(page)).toBeHidden();
    await expect(page.getByText("Assunto da outra conta")).toHaveCount(0);
  });

  test("com o relógio do computador errado, o dia é o do serviço", async ({ page, app }) => {
    // Três dias adiantado.
    await page.clock.setFixedTime(new Date(Date.now() + 3 * 24 * 60 * 60 * 1000));
    await app.abrir();
    const enviados = envios(page);
    await criar(page);

    await expect(linhas(page)).toContainText("Hoje");
    await page.reload();
    await expect(linhas(page)).toContainText("Hoje");
    expect(enviados).toHaveLength(1);
  });

  test("hora do serviço um pouco atrás não troca a ordem das tarefas", async ({ page, app }) => {
    await app.abrir();
    await criar(page, "Primeira");
    // Daqui em diante a hora das respostas vem 3 segundos atrás, como o cabeçalho sem
    // milissegundos e a rede podem fazer. O relógio da tela não pode voltar por isso.
    await page.route("**/api/v1/**", async (rota) => {
      const resposta = await rota.fetch();
      const atrasada = new Date(Date.now() - 3000).toUTCString();
      await rota.fulfill({
        response: resposta,
        headers: { ...resposta.headers(), date: atrasada },
      });
    });
    await criar(page, "Segunda");
    await criar(page, "Terceira");
    await page.reload();

    await expect(linhas(page)).toContainText(["Primeira", "Segunda", "Terceira"]);
    // Uma leitura pode estar no meio do interceptador: solta e espera, senão ela acaba depois do
    // teste e o erro cai nele ou no seguinte.
    await page.unrouteAll({ behavior: "wait" });
  });

  test("com sessão, a raiz é o Painel", async ({ page, app }) => {
    await app.abrir();
    await page.goto(ENDERECOS.painel);

    await expect(bloco(page)).toBeVisible();
    await expect(page.getByRole("heading", { name: /Comece o dia/ })).toHaveCount(0);
  });

  test("sem sessão, a raiz é a página pública, e senha errada não entra", async ({ page }) => {
    await page.goto(ENDERECOS.painel);
    await expect(page.getByRole("heading", { name: /Comece o dia/ })).toBeVisible();
    await expect(bloco(page)).toHaveCount(0);
    // A descrição para busca só fala do que existe.
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      "content",
      /^As tarefas de hoje/,
    );
    await page.getByRole("banner").getByRole("link", { name: "Entrar" }).click();
    await expect(page).toHaveURL(/\/entrar$/);
    const { email } = await criarConta();

    await page.getByLabel("E-mail").fill(email);
    await page.getByLabel("Senha").fill("senha-errada-de-teste");
    await page.getByRole("button", { name: "Entrar" }).click();

    const aviso = page.getByRole("main").getByRole("alert");
    await expect(aviso).toHaveText("E-mail ou senha incorretos.");
    await expect(page.getByLabel("E-mail")).toHaveValue(email);
    await expect(page).toHaveURL(/\/entrar$/);

    const ausente = email.replace("@exemplo.invalid", "@ausente.exemplo.invalid");
    await page.getByLabel("E-mail").fill(ausente);
    await page.getByLabel("Senha").fill("senha-errada-de-teste");
    const respostaAusente = page.waitForResponse("**/api/entrar");
    await page.getByRole("button", { name: "Entrar" }).click();

    expect((await respostaAusente).status()).toBe(401);
    await expect(aviso).toHaveText("E-mail ou senha incorretos.");
    await expect(page.getByLabel("E-mail")).toHaveValue(ausente);
    await expect(page).toHaveURL(/\/entrar$/);
  });
});

test("voltar do navegador fecha Nova tarefa e avançar não a reabre", async ({ page, app }) => {
  await app.abrir();
  const janela = await abrirJanela(page);
  await expect(janela).toBeVisible();
  await campo(janela).fill("Rascunho descartado ao voltar");
  await page.goBack();
  await expect(janela).toBeHidden();
  await expect(page.getByRole("heading", { name: "Tarefas de hoje", exact: true })).toBeVisible();
  await page.goForward();
  await expect(janela).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Tarefas de hoje", exact: true })).toBeVisible();
});

test("voltar durante envio mantém a janela até a resposta", async ({ page, app }) => {
  await app.abrir();
  const janela = await abrirJanela(page);
  await campo(janela).fill("Tarefa sintética em envio");
  const liberar = await app.segurarEnvio();
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(janela.getByRole("button", { name: "Salvar tarefa" })).toBeDisabled();
  await page.goBack();
  await expect(janela).toBeVisible();
  await expect(campo(janela)).toHaveValue("Tarefa sintética em envio");
  await liberar();
  await expect(salva(page)).toBeVisible();
});

test("fechar e reabrir a janela não recebe uma volta atrasada", async ({ page, app }) => {
  await app.abrir();
  const janela = await abrirJanela(page);
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await expect(janela).toBeHidden();
  expect(await page.evaluate(() => history.state?.janelaTarefa)).toBeUndefined();
  await adicionar(page).click();
  await campo(janela).fill("Rascunho sintético");
  await expect(campo(janela)).toHaveValue("Rascunho sintético");
});

test("a auditoria compõe a névoa sRGB sem perder o alfa nem ignorar texto ilegível", async ({
  page,
}) => {
  await page.setContent(`
    <main style="background: black">
      <p style="background: color(srgb 1 1 1 / 0.5); color: black">Leitura suficiente</p>
      <p style="background: rgb(255,255,255); color: color(srgb 0.2 0.2 0.2)">Texto escuro</p>
      <p id="claro" style="background: color(srgb 1 1 1 / 0.5); color: white">Texto claro</p>
      <p id="igual" style="background: white; color: color(srgb 1 1 1)">Sem contraste</p>
    </main>
  `);
  const achados = await auditarPagina(page, "main");
  expect(achados.map(({ tipo, elemento }) => ({ tipo, elemento }))).toEqual([
    { tipo: "texto", elemento: "p#claro" },
    { tipo: "texto", elemento: "p#igual" },
  ]);
  expect(Number(achados[0]?.detalhe)).toBeCloseTo(3.98, 1);
  expect(achados[1]?.detalhe).toBe("1.000");
});
