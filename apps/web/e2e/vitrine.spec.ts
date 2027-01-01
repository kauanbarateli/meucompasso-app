import { writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { injetarEstilo } from "../roteiro/estilo.ts";
import { auditarPagina } from "./auditoria";

test("navega pelo diálogo com teclado e comunica o erro", async ({ page }) => {
  await page.goto("");
  const abrir = page.getByRole("button", { name: "Criar tarefa" }).first();
  await abrir.focus();
  await page.keyboard.press("Enter");
  const dialogo = page.getByRole("dialog", { name: "Nova tarefa" });
  await expect(dialogo).toBeVisible();
  await dialogo.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(dialogo.getByRole("alert")).toHaveText("Informe um título para a tarefa.");
  await expect(dialogo.getByLabel("O que você precisa fazer?")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await page.keyboard.press("Escape");
  await expect(dialogo).not.toBeVisible();
  await expect(abrir).toBeFocused();
});

test("trocar o tema não inicia transição de cor nos controles", async ({ page }) => {
  await page.goto("");
  await page.getByRole("button", { name: "Tema: claro" }).click();
  await expect(page.getByRole("button", { name: "Tema: Grafite" })).toBeVisible();
  const animacoes = await page
    .locator(".vitrine")
    .evaluate(
      (raiz) =>
        raiz
          .getAnimations({ subtree: true })
          .filter(
            (animacao) =>
              animacao instanceof CSSTransition &&
              animacao.transitionProperty === "background-color",
          ).length,
    );
  expect(animacoes).toBe(0);
});

test("cursor, pressionamento e seleção respondem à interação", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("");
  for (const tema of ["claro", "grafite"]) {
    if (tema === "grafite") {
      await page.getByRole("button", { name: "Tema: claro" }).click();
      await expect(page.getByRole("button", { name: "Tema: Grafite" })).toBeVisible();
    }
    for (const [variante, token] of [
      ["principal", "--mc-acao-horizonte"],
      ["suave", "--mc-superficie-selecao"],
      ["contorno", "--mc-superficie-botao"],
      ["texto", "--mc-acao-suave"],
    ] as const) {
      const botao = page.locator(`.amostras > .botao--${variante}`).first();
      await botao.hover();
      const sobre = await botao.evaluate((el) => {
        const { textDecorationLine, filter } = getComputedStyle(el);
        return { sublinhado: textDecorationLine.includes("underline"), filtro: filter };
      });
      // Sublinhado é de link: só o botão de texto, que tem cara de um, o ganha.
      expect(sobre.sublinhado, `${tema}: ${variante} sob o cursor`).toBe(variante === "texto");
      if (variante !== "texto") expect(sobre.filtro).toContain("brightness");
      await page.mouse.down();
      const cores = await botao.evaluate((el, nomeToken) => {
        const amostra = document.createElement("span");
        amostra.style.color = `var(${nomeToken})`;
        el.append(amostra);
        const esperado = getComputedStyle(amostra).color;
        amostra.remove();
        return { real: getComputedStyle(el).backgroundColor, esperado };
      }, token);
      expect(cores.real, `${tema}: ${variante} pressionado`).toBe(cores.esperado);
      await page.mouse.up();
    }
  }
  const parcial = page.getByRole("checkbox", { name: "Parcial" });
  await parcial.focus();
  await page.keyboard.press("Space");
  await expect(parcial).toBeChecked({ indeterminate: true });
  await page.keyboard.press("Space");
  await expect(parcial).toBeChecked({ indeterminate: true });
});

test("menu ativo acompanha o histórico de navegação", async ({ page }) => {
  await page.goto("");
  const menu = page.locator(".vitrine > .menu");
  const componentes = menu.getByRole("link", { name: "Componentes 3" });
  const estados = menu.getByRole("link", { name: "Estados" });
  await expect(componentes).toHaveAttribute("aria-current", "page");
  await estados.click();
  await expect(estados).toHaveAttribute("aria-current", "page");
  await page.goBack();
  await expect(componentes).toHaveAttribute("aria-current", "page");
});

test("carregamento mantém foco e impede uma segunda ação", async ({ page }) => {
  await page.goto("");
  const carregando = page.getByRole("button", { name: "principal: carregando" });
  await expect(carregando).toHaveAttribute("aria-disabled", "true");
  await carregando.focus();
  await expect(carregando).toBeFocused();
});

test("anúncios nascem em regiões existentes e devolvem o foco", async ({ page }) => {
  await page.goto("");
  const status = page.getByRole("status", { name: "Anúncios de avisos" });
  const alerta = page.getByRole("alert", { name: "Erros de avisos" });
  await expect(status).toBeAttached();
  await expect(alerta).toBeAttached();
  await expect(status).toBeEmpty();
  await expect(alerta).toBeEmpty();
  await page.getByRole("button", { name: "Criar aviso de sucesso" }).click();
  await expect(status).toContainText("Alteração salva.");
  await page.getByRole("button", { name: "Criar aviso de atenção" }).click();
  await expect(status).toContainText("Sincronização pendente.");
  await page.getByRole("button", { name: "Criar aviso de erro" }).click();
  await expect(alerta).toContainText("Não foi possível salvar.");
  await page.getByRole("button", { name: "Dispensar: Alteração salva." }).click();
  await expect(
    page.getByRole("button", { name: "Dispensar: Sincronização pendente." }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Dispensar: Não foi possível salvar." }).click();
  await expect(page.getByRole("button", { name: "Criar aviso de erro" })).toBeFocused();
});

test("componentes isolados preservam refs, descrição, foco e seleção controlada", async ({
  page,
  baseURL,
}, info) => {
  const endereco = new URL(
    info.project.name === "next" ? "/isolada" : "/isolada.html",
    baseURL ?? "http://localhost",
  ).href;
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
  await page.goto(endereco);
  await expect(page.locator(".vitrine")).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveAttribute("data-mc-theme", /.+/);
  const tokens = () =>
    page.evaluate(() => {
      const estilo = getComputedStyle(document.documentElement);
      return Object.fromEntries(
        Array.from(estilo)
          .filter((chave) => chave.startsWith("--mc-"))
          .sort()
          .map((chave) => [chave, estilo.getPropertyValue(chave).trim()]),
      );
    });
  const automatico = await tokens();
  await page.getByRole("button", { name: "Usar Grafite" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-mc-theme", "grafite");
  expect(await tokens()).toEqual(automatico);
  const campo = page.getByRole("textbox", { name: "Campo isolado" });
  await expect(campo).toHaveAttribute("aria-describedby", "dica-isolada campo-isolado-erro");
  await page.getByRole("button", { name: "Focar campo" }).click();
  await expect(campo).toBeFocused();
  const selecao = page.getByRole("checkbox", { name: "Seleção controlada" });
  await expect(selecao).toBeChecked({ indeterminate: true });
  await page.getByRole("button", { name: "Focar seleção" }).click();
  await expect(selecao).toBeFocused();
  await page.keyboard.press("Space");
  await expect(selecao).toBeChecked();
  const operacao = page.getByRole("button", { name: "Operação isolada" });
  await operacao.click();
  await expect(operacao).toBeFocused();
  await expect(operacao).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Quantidade de ações")).toHaveText("1");
  await page.getByRole("button", { name: "Focar operação" }).click();
  await expect(operacao).toBeFocused();
});

test("auditoria descobre componentes e estados nos dois temas", async ({ page, baseURL }, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const rota of [
    info.project.name === "next" ? "/vitrine" : "/vitrine.html",
    info.project.name === "next" ? "/isolada" : "/isolada.html",
  ]) {
    await page.goto(new URL(rota, baseURL ?? "http://localhost").href);
    if (!rota.includes("isolada")) {
      await page.getByRole("button", { name: "Criar aviso de sucesso" }).click();
      await page.getByRole("button", { name: "Criar aviso de atenção" }).click();
      await page.getByRole("button", { name: "Criar aviso de erro" }).click();
    }
    for (const tema of ["claro", "grafite"]) {
      if (rota.includes("isolada"))
        await page
          .getByRole("button", { name: tema === "claro" ? "Usar claro" : "Usar Grafite" })
          .click();
      else if (tema === "grafite") await page.getByRole("button", { name: "Tema: claro" }).click();
      if (tema === "claro" && !rota.includes("isolada"))
        await expect(page.locator("html")).not.toHaveAttribute("data-mc-theme", /.+/);
      else await expect(page.locator("html")).toHaveAttribute("data-mc-theme", tema);
      await page.keyboard.press("Tab");
      expect(await auditarPagina(page), `${rota}: ${tema}`).toEqual([]);
      const abrir = rota.includes("isolada")
        ? page.getByRole("button", { name: "Abrir diálogo isolado" })
        : page.getByRole("button", { name: "Criar tarefa" }).first();
      await abrir.click();
      await page.keyboard.press("Tab");
      expect(await auditarPagina(page, ".dialogo[open]"), `${rota}: diálogo ${tema}`).toEqual([]);
      await page.keyboard.press("Escape");
    }
  }
});

test("auditoria acusa controles, contorno, opacidade e movimento inválidos", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("");
  await page.evaluate(() => {
    const area = document.createElement("div");
    area.innerHTML =
      '<textarea id="prova-textarea" tabindex="-1" style="border:0"></textarea><div id="prova-botao" role="button">Exemplo</div><span id="prova-opacidade" style="opacity:.1">Exemplo</span><span id="prova-movimento" style="transition-duration:2s;animation:teste 2s linear infinite">Exemplo</span>';
    document.body.append(area);
  });
  const achados = await auditarPagina(page);
  expect(achados).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ tipo: "foco", elemento: "textarea#prova-textarea" }),
      expect.objectContaining({ tipo: "foco", elemento: "div#prova-botao" }),
      expect.objectContaining({ tipo: "contorno", elemento: "textarea#prova-textarea" }),
      expect.objectContaining({ tipo: "opacidade", elemento: "span#prova-opacidade" }),
      expect.objectContaining({ tipo: "movimento", elemento: "span#prova-movimento" }),
    ]),
  );
});

test("Papel e anil carrega a Plex em dois pesos e alinha os algarismos", async ({ page }) => {
  await page.goto("");
  const contador = page.locator(".bloco-contador").first();
  await expect(contador).toHaveCSS("font-family", /^(["']?)IBM Plex Sans Condensed\1(?:,|$)/);
  await expect(contador).toHaveCSS("font-variant-numeric", "tabular-nums");
  const medidas = await contador.evaluate(async (elemento) => {
    // WebKit pode serializar o primeiro nome da lista sem aspas.
    const familia = getComputedStyle(elemento).fontFamily.split(",")[0]?.trim();
    const fontes = await Promise.all(
      [500, 700].map((peso) => document.fonts.load(`${peso} 48px ${familia}`)),
    );
    const amostra = document.createElement("span");
    amostra.style.font = "var(--mc-type-numero)";
    amostra.style.display = "inline-block";
    amostra.style.width = "max-content";
    elemento.append(amostra);
    const larguras = ["11:11", "88:88"].map((texto) => {
      amostra.textContent = texto;
      return amostra.getBoundingClientRect().width;
    });
    amostra.remove();
    return { pesos: fontes.map((lista) => lista[0]?.weight), larguras };
  });
  expect(medidas.pesos).toEqual(["500", "700"]);
  expect(medidas.larguras[0]).toBeGreaterThan(0);
  expect(medidas.larguras[0]).toBe(medidas.larguras[1]);
});

test("Papel e anil respeita a redução de movimento e a versão sólida nos dois temas", async ({
  page,
}) => {
  await page.goto("");
  const botao = page.getByRole("button", { name: "Principal", exact: true });
  const medidas = () =>
    botao.evaluate((el) => {
      const estilo = getComputedStyle(el);
      const token = (nome: string) => estilo.getPropertyValue(`--mc-${nome}`).trim();
      // O Next pode abreviar 120ms como .12s ao compactar os estilos.
      const milissegundos = (valor: string) => {
        if (!/^([0-9]+(\.[0-9]+)?|\.[0-9]+)m?s$/.test(valor))
          throw new Error(`Tempo inválido: ${valor}`);
        return Number.parseFloat(valor) * (valor.endsWith("ms") ? 1 : 1000);
      };
      return {
        resposta: milissegundos(estilo.transitionDuration),
        pressao: milissegundos(token("duracao-rapida")),
        escala: Number(token("escala-pressionado")),
        dialogo: milissegundos(token("duracao-dialogo")),
        degrade:
          token("vidro-frente").startsWith("linear-gradient(") &&
          token("vidro-frente").includes("18%"),
        solido: ["topo", "centro", "base", "frente"].every(
          (faixa) => token(`vidro-${faixa}`) === token("superficie-painel"),
        ),
        desfoque: token("desfoque-dialogo"),
      };
    });
  for (const tema of ["claro", "grafite"]) {
    await page.emulateMedia({ reducedMotion: "no-preference", contrast: "no-preference" });
    await page.evaluate((valor) => {
      const raiz = document.documentElement;
      raiz.setAttribute("data-mc-theme", valor);
      raiz.removeAttribute("data-mc-sem-transparencia");
      raiz.removeAttribute("data-mc-reduzir-movimento");
    }, tema);
    expect(await medidas()).toEqual({
      resposta: 180,
      pressao: 120,
      escala: 0.98,
      dialogo: 260,
      degrade: true,
      solido: false,
      desfoque: "12px",
    });
    const reduzido = {
      resposta: 0,
      pressao: 0,
      escala: 1,
      dialogo: 0,
      degrade: false,
      solido: true,
      desfoque: "0px",
    };
    await page.emulateMedia({ reducedMotion: "reduce", contrast: "more" });
    expect(await medidas()).toEqual(reduzido);
    await page.emulateMedia({ reducedMotion: "no-preference", contrast: "no-preference" });
    await page.evaluate(() => {
      document.documentElement.setAttribute("data-mc-sem-transparencia", "");
      document.documentElement.setAttribute("data-mc-reduzir-movimento", "");
    });
    expect(await medidas()).toEqual(reduzido);
  }
});

test("mostra foco em todos os controles disponíveis nos dois temas", async ({ page }) => {
  await page.goto("");
  for (const [tema, cor] of [
    ["claro", "rgb(48, 75, 198)"],
    ["grafite", "rgb(150, 174, 255)"],
  ] as const) {
    if (tema === "grafite") {
      await page.getByRole("button", { name: "Tema: claro" }).click();
      await expect(page.getByRole("button", { name: "Tema: Grafite" })).toBeVisible();
    }
    await page.keyboard.press("Tab");
    const controles = page
      .locator(".vitrine")
      .locator("button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href]");
    for (const controle of await controles.all()) {
      if (!(await controle.isVisible())) continue;
      await controle.focus();
      await expect(controle).toBeFocused();
      const foco = await controle.evaluate((elemento) => {
        const estilo = getComputedStyle(elemento);
        return [estilo.outlineWidth, estilo.outlineOffset, estilo.outlineColor];
      });
      expect(foco).toEqual(["3px", "1px", cor]);
    }
  }
});

test("os controles têm nome e expõem seus estados acessíveis", async ({ page }) => {
  await page.goto("");
  const elementos = page.locator("body *");
  const indices = await elementos.evaluateAll((lista) =>
    lista.flatMap((el, indice) => {
      const tag = el.tagName.toLowerCase();
      const papel = el.getAttribute("role") ?? "";
      const nativo =
        ["button", "input", "select", "textarea", "progress"].includes(tag) ||
        (tag === "a" && el.hasAttribute("href"));
      const interativo =
        nativo ||
        [
          "button",
          "checkbox",
          "link",
          "radio",
          "switch",
          "textbox",
          "combobox",
          "tab",
          "progressbar",
        ].includes(papel) ||
        el.hasAttribute("tabindex");
      return interativo &&
        el.getBoundingClientRect().width > 0 &&
        el.getBoundingClientRect().height > 0
        ? [indice]
        : [];
    }),
  );
  for (const indice of indices) await expect(elementos.nth(indice)).toHaveAccessibleName(/\S/);
  await expect(page.getByRole("checkbox", { name: "Parcial" })).toBeChecked({
    indeterminate: true,
  });
  await expect(page.getByRole("checkbox", { name: "Feita", exact: true })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Aberta", exact: true })).not.toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Indisponível", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "principal: carregando" })).toHaveAttribute(
    "aria-busy",
    "true",
  );
  await expect(page.getByRole("link", { name: "Ativo", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByRole("alert", { name: "Erros de avisos" })).toBeAttached();
});

test("mantém aviso de erro até a dispensa", async ({ page }) => {
  await page.goto("");
  await page.getByRole("button", { name: "Criar aviso de erro" }).click();
  const erro = page.getByRole("alert", { name: "Erros de avisos" });
  await expect(erro).toContainText("Não foi possível salvar.");
  await page.getByRole("button", { name: "Dispensar: Não foi possível salvar." }).click();
  await expect(erro).toBeEmpty();
});

test("componentes preservam a geometria e os estados especificados", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("");
  for (const tema of ["claro", "grafite"]) {
    if (tema === "grafite") {
      await page.getByRole("button", { name: "Tema: claro" }).click();
      await expect(page.getByRole("button", { name: "Tema: Grafite" })).toBeVisible();
    }
    const botaoBase = page.getByRole("button", { name: "Principal", exact: true });
    const geometriaBotao = await botaoBase.evaluate((el) => ({
      largura: el.getBoundingClientRect().width,
      altura: el.getBoundingClientRect().height,
      raio: getComputedStyle(el).borderRadius,
      recuo: getComputedStyle(el).paddingLeft,
    }));
    // MS-01 arredonda a ação principal em pílula, mantendo o alvo e o recuo.
    expect(geometriaBotao).toEqual({ largura: 160, altura: 40, raio: "999px", recuo: "12px" });
    expect(
      await botaoBase.evaluate((el) => Number.parseFloat(getComputedStyle(el).letterSpacing)),
    ).toBeCloseTo(-0.168, 3);
    const menu = page.locator(".vitrine > .menu");
    expect(await menu.evaluate((el) => el.getBoundingClientRect().width)).toBe(216);
    const busca = menu.getByRole("searchbox", { name: "Buscar" });
    const geometriaBusca = await busca.evaluate((el) => ({
      largura: el.getBoundingClientRect().width,
      altura: el.getBoundingClientRect().height,
      icone: el.parentElement?.querySelector("svg")?.getBoundingClientRect().width,
    }));
    expect(geometriaBusca).toEqual({ largura: 183, altura: 36, icone: 16 });
    const itemMenu = menu.getByRole("link", { name: "Componentes 3" });
    const geometriaMenu = await itemMenu.evaluate((el) => ({
      largura: el.getBoundingClientRect().width,
      altura: el.getBoundingClientRect().height,
      raio: getComputedStyle(el).borderRadius,
      recuo: getComputedStyle(el).paddingLeft,
      intervalo: getComputedStyle(el).columnGap,
      icone: el.querySelector("svg")?.getBoundingClientRect().width,
    }));
    expect(geometriaMenu).toEqual({
      largura: 187,
      altura: 39,
      raio: "10px",
      recuo: "13px",
      intervalo: "11px",
      icone: 20,
    });
    const bloco = page.locator(".amostra-bloco-cheio");
    const geometriaBloco = await bloco.evaluate((el) => ({
      largura: el.getBoundingClientRect().width,
      altura: el.getBoundingClientRect().height,
      raio: getComputedStyle(el).borderRadius,
      icone: el.querySelector(".bloco-cabecalho svg")?.getBoundingClientRect().width,
      acao: el.querySelector(".botao-icone")?.getBoundingClientRect().width,
      progresso: el.querySelector("progress")?.getBoundingClientRect().width,
      progressoAltura: el.querySelector("progress")?.getBoundingClientRect().height,
      iconeX: Math.round(
        (el.querySelector(".bloco-cabecalho svg")?.getBoundingClientRect().left ?? 0) -
          el.getBoundingClientRect().left,
      ),
      iconeY: Math.round(
        (el.querySelector(".bloco-cabecalho svg")?.getBoundingClientRect().top ?? 0) -
          el.getBoundingClientRect().top,
      ),
      divisor: Math.round(
        (el.querySelector(".bloco-cabecalho")?.getBoundingClientRect().bottom ?? 0) -
          el.getBoundingClientRect().top -
          1,
      ),
    }));
    expect(
      await bloco
        .locator("h3")
        .evaluate((el) => Number.parseFloat(getComputedStyle(el).letterSpacing)),
    ).toBeCloseTo(-0.48, 3);
    expect(geometriaBloco).toEqual({
      largura: 652,
      altura: 332,
      raio: "20px",
      icone: 20,
      acao: 32,
      progresso: 51,
      progressoAltura: 5,
      iconeX: 22,
      iconeY: 22,
      divisor: 61,
    });
    const linha = page.locator(".item-lista:not(.item-lista--compacta)").first();
    const compacta = page.locator(".item-lista--compacta").first();
    await expect(linha).toHaveCSS("min-height", "64px");
    await expect(compacta).toHaveCSS("min-height", "50px");
    const caixaCompacta = await compacta.locator('input[type="checkbox"]').evaluate((el) => ({
      largura: el.getBoundingClientRect().width,
      altura: el.getBoundingClientRect().height,
      sombra: getComputedStyle(el).boxShadow,
      alvoLargura: el.closest("label")?.getBoundingClientRect().width,
      alvoAltura: el.closest("label")?.getBoundingClientRect().height,
    }));
    expect(caixaCompacta).toMatchObject({
      largura: 19,
      altura: 19,
      alvoLargura: 38,
      alvoAltura: 42,
    });
    expect(caixaCompacta.sombra).toContain("0.4px");
    const caixa = linha.locator('input[type="checkbox"]');
    const geometriaCaixa = await caixa.evaluate((el) => ({
      largura: el.getBoundingClientRect().width,
      altura: el.getBoundingClientRect().height,
      raio: getComputedStyle(el).borderRadius,
      deslocamento:
        el.getBoundingClientRect().left - (el.closest("li")?.getBoundingClientRect().left ?? 0),
    }));
    expect(geometriaCaixa).toEqual({ largura: 20, altura: 20, raio: "6px", deslocamento: 14 });
    await expect(
      page.getByRole("button", { name: /Planejar entrega ClickUp/ }).first(),
    ).toHaveAttribute("aria-pressed", "true");
    const dimensoes = await page.locator("#campo-repouso").evaluate((el) => ({
      largura: el.getBoundingClientRect().width,
      altura: el.getBoundingClientRect().height,
      raio: getComputedStyle(el).borderRadius,
      recuo: getComputedStyle(el).paddingLeft,
      y: el.getBoundingClientRect().y,
    }));
    expect(dimensoes).toMatchObject({ largura: 304, altura: 44, raio: "12px", recuo: "14px" });
    const erroY = await page
      .locator("#campo-invalido")
      .evaluate((el) => el.getBoundingClientRect().y);
    const vizinhoY = await page
      .locator("#campo-indisponivel")
      .evaluate((el) => el.getBoundingClientRect().y);
    expect(erroY).toBe(vizinhoY);
    await expect(page.getByRole("textbox", { name: "Indisponível" })).toBeDisabled();
    await page.getByRole("button", { name: "Criar tarefa" }).first().click();
    const dialogo = page.getByRole("dialog", { name: "Nova tarefa" });
    await expect(dialogo.getByRole("button", { name: "Fechar" })).toBeVisible();
    const geometriaDialogo = await dialogo.evaluate((el) => ({
      largura: el.getBoundingClientRect().width,
      altura: el.getBoundingClientRect().height,
      raio: getComputedStyle(el).borderRadius,
      campo: el.querySelector("input")?.getBoundingClientRect().width,
      fechar: el.querySelector(".dialogo-fechar svg")?.getBoundingClientRect().width,
    }));
    expect(geometriaDialogo).toEqual({
      largura: 484,
      altura: 316,
      raio: "24px",
      campo: 428,
      fechar: 18,
    });
    await expect(dialogo.getByText("O que você precisa fazer?")).toBeVisible();
    await expect(dialogo.getByRole("combobox", { name: "Prazo" })).toHaveValue("hoje");
    await expect(dialogo.getByText("· Tarefa pessoal")).toBeVisible();
    await expect(dialogo.getByRole("button", { name: "Salvar tarefa" })).toBeVisible();
    const veu = await dialogo.evaluate((el) => ({
      filtro: getComputedStyle(el, "::backdrop").backdropFilter,
      cor: getComputedStyle(el, "::backdrop").backgroundColor,
    }));
    expect(veu.filtro).toBe("blur(12px)");
    expect(veu.cor).toBe("rgba(13, 25, 44, 0.32)");
    await page.keyboard.press("Escape");
  }
});

test("a seleção aberta mantém a geometria em escala 2x", async ({ browser, baseURL }) => {
  const contexto = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    deviceScaleFactor: 2,
    viewport: { width: 1440, height: 1048 },
    reducedMotion: "reduce",
  });
  try {
    const pagina = await contexto.newPage();
    await pagina.goto("");
    for (const tema of ["claro", "grafite"]) {
      if (tema === "grafite") {
        await pagina.getByRole("button", { name: "Tema: claro" }).click();
        await expect(pagina.getByRole("button", { name: "Tema: Grafite" })).toBeVisible();
      }
      const caixa = pagina.getByRole("checkbox", { name: "Aberta", exact: true });
      const medida = await caixa.evaluate((el) => ({
        largura: el.getBoundingClientRect().width,
        altura: el.getBoundingClientRect().height,
        raio: getComputedStyle(el).borderRadius,
        traco: getComputedStyle(el).borderLeftWidth,
        sombra: getComputedStyle(el).boxShadow,
      }));
      expect(medida).toMatchObject({ largura: 20, altura: 20, raio: "6px", traco: "1px" });
      expect(medida.sombra).toContain("0.5px");
      const captura = await caixa.screenshot();
      const pixels = await pagina.evaluate(async (base64) => {
        const imagem = new Image();
        imagem.src = `data:image/png;base64,${base64}`;
        await imagem.decode();
        const tela = document.createElement("canvas");
        tela.width = imagem.width;
        tela.height = imagem.height;
        const contexto = tela.getContext("2d");
        if (!contexto) throw new Error("Canvas indisponível");
        contexto.drawImage(imagem, 0, 0);
        const dados = contexto.getImageData(0, Math.floor(imagem.height / 2), imagem.width, 1).data;
        const cor = (x: number) => [...dados.slice(x * 4, x * 4 + 3)];
        const borda = cor(0),
          dentro = cor(8);
        const distancia = (a: number[], b: number[]) =>
          a.reduce((total, canal, indice) => total + Math.abs(canal - (b[indice] ?? 0)), 0);
        let espessura = 0;
        while (
          espessura < 8 &&
          distancia(cor(espessura), borda) < distancia(cor(espessura), dentro)
        )
          espessura++;
        return { largura: imagem.width, altura: imagem.height, espessura };
      }, captura.toString("base64"));
      expect(pixels).toEqual({ largura: 40, altura: 40, espessura: 3 });
      if (process.env.FN03_CAPTURAS)
        writeFileSync(
          `${process.env.FN03_CAPTURAS}/${test.info().project.name}-${tema}-selecao-2x.png`,
          captura,
        );
    }
  } finally {
    await contexto.close();
  }
});

test("registra capturas antes e depois do contraste", async ({ page }) => {
  test.skip(!process.env.FN03_CAPTURAS, "Capturas são geradas sob demanda.");
  await page.setViewportSize({ width: 1440, height: 1048 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("");
  await page.evaluate(() => document.fonts.ready);
  await page.getByRole("button", { name: "Criar aviso de sucesso" }).click();
  await page.getByRole("button", { name: "Criar aviso de atenção" }).click();
  await page.getByRole("button", { name: "Criar aviso de erro" }).click();
  await expect(page.getByRole("alert", { name: "Erros de avisos" })).toContainText(
    "Não foi possível salvar.",
  );
  await page.getByRole("button", { name: "Tema: claro" }).click();
  await expect(page.getByRole("button", { name: "Tema: Grafite" })).toBeVisible();
  await page.getByRole("button", { name: "Tema: Grafite" }).click();
  await expect(page.getByRole("button", { name: "Tema: claro" })).toBeVisible();
  for (const tema of ["claro", "grafite"]) {
    if (tema === "grafite") {
      await page.getByRole("button", { name: "Tema: claro" }).click();
      await expect(page.getByRole("button", { name: "Tema: Grafite" })).toBeVisible();
    }
    async function conferirFoto() {
      await page.mouse.move(0, 0);
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => document.fonts.status)).toBe("loaded");
      await expect(page.locator("html")).toHaveAttribute("data-mc-theme", tema);
      for (const [classe, propriedade, token] of [
        ["principal", "backgroundColor", "--mc-acao-horizonte"],
        ["principal", "color", "--mc-texto-sobre-acao"],
        ["contorno", "borderColor", "--mc-controle-contorno"],
        ["suave", "backgroundColor", "--mc-acao-suave"],
      ] as const) {
        const cores = await page
          .locator(`.amostras > .botao--${classe}`)
          .first()
          .evaluate(
            (elemento, dados) => {
              const amostra = document.createElement("span");
              amostra.style.color = `var(${dados.token})`;
              elemento.append(amostra);
              const esperado = getComputedStyle(amostra).color;
              amostra.remove();
              return { real: getComputedStyle(elemento)[dados.propriedade], esperado };
            },
            { propriedade, token },
          );
        expect(cores.real, `${tema}: ${classe}`).toBe(cores.esperado);
      }
      expect(
        await page
          .locator(".vitrine")
          .evaluate((raiz) => raiz.getAnimations({ subtree: true }).length),
      ).toBe(0);
    }
    await conferirFoto();
    const raiz = process.env.FN03_CAPTURAS;
    await page.screenshot({
      path: `${raiz}/${test.info().project.name}-${tema}-depois.png`,
      fullPage: true,
    });
    const anterior = await injetarEstilo(
      page,
      tema === "claro"
        ? '[data-mc-theme="claro"] { --mc-controle-contorno: #B7C0CC; --mc-controle-caixa: #94A1B2; --mc-texto-discreto: #616C7C; }'
        : '[data-mc-theme="grafite"] { --mc-controle-contorno: #727882; }',
    );
    await conferirFoto();
    await page.screenshot({
      path: `${raiz}/${test.info().project.name}-${tema}-antes.png`,
      fullPage: true,
    });
    await anterior();
    await page.getByRole("button", { name: "Criar tarefa" }).first().click();
    await expect(page.getByRole("dialog", { name: "Nova tarefa" })).toBeVisible();
    await conferirFoto();
    await page.screenshot({
      path: `${raiz}/${test.info().project.name}-${tema}-dialogo.png`,
      fullPage: false,
    });
    await page.keyboard.press("Escape");
  }
});

for (const temaCor4 of ["claro", "grafite"] as const) {
  test.describe(`COR4 · ${temaCor4}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
      await page.goto("");
      if (temaCor4 === "grafite") await page.getByRole("button", { name: "Tema: claro" }).click();
    });

    test("COR4 · 17-546, 17-551 e 17-556: recuo direito da linha normal", async ({ page }) => {
      for (const linha of await page.locator(".item-lista:not(.item-lista--compacta)").all()) {
        const recuo = await linha.evaluate(
          (el) =>
            el.getBoundingClientRect().right -
            (el.querySelector(".item-lista-detalhe")?.getBoundingClientRect().right ?? 0),
        );
        expect.soft(recuo).toBe(19);
      }
    });

    test("COR4 · 3-214 e 3-222: hora da compacta", async ({ page }) => {
      const medidas = await page
        .locator(".amostra-bloco-cheio .item-lista--compacta")
        .first()
        .evaluate((el) => {
          const hora = el.querySelector(".item-lista-detalhe")?.getBoundingClientRect();
          return {
            linha: el.getBoundingClientRect().right - (hora?.right ?? 0),
            bloco: (el.closest(".bloco")?.getBoundingClientRect().right ?? 0) - (hora?.right ?? 0),
          };
        });
      expect(medidas).toEqual({ linha: 10, bloco: 25 });
    });

    test("COR4 · 3-223: divisor e título da compacta", async ({ page }) => {
      const medidas = await page
        .locator(".amostra-bloco-cheio .item-lista--compacta")
        .nth(1)
        .evaluate((el) => {
          const bloco = el.closest(".bloco")?.getBoundingClientRect();
          const divisor = getComputedStyle(el, "::before");
          return {
            titulo:
              (el.querySelector(".item-lista-titulo")?.getBoundingClientRect().left ?? 0) -
              (bloco?.left ?? 0),
            divisorX:
              el.getBoundingClientRect().left +
              Number.parseFloat(divisor.left) -
              (bloco?.left ?? 0),
            divisorLargura: Number.parseFloat(divisor.width),
          };
        });
      expect(medidas).toEqual({ titulo: 54, divisorX: 54, divisorLargura: 574 });
      const alvo = page
        .locator(".amostra-bloco-cheio .item-lista--compacta")
        .first()
        .locator(".selecao");
      await alvo.click({ position: { x: 36, y: 21 }, timeout: 1500 });
      await expect(alvo.locator("input")).toBeChecked();
    });

    test("COR4 · 3-216, 3-217 e 3-221: coluna externa opcional", async ({ page }) => {
      const linha = page
        .locator(".amostra-bloco-cheio .item-lista--compacta")
        .filter({ hasText: "Planejar entrega" });
      await expect(linha.locator(".item-lista-origem")).toHaveText("Aurora");
      const coluna = linha.locator(".item-lista-vinculo");
      await expect(coluna).toContainText("ClickUp");
      await expect(coluna.locator("svg")).toHaveCount(1);
      expect(await coluna.locator("svg").evaluate((el) => el.getBoundingClientRect().width)).toBe(
        16,
      );
      await expect(
        page
          .locator(".amostra-bloco-cheio .item-lista--compacta")
          .first()
          .locator(".item-lista-vinculo"),
      ).toHaveCount(0);
    });

    test("COR4 · 3-203 e 3-204: contador e progresso junto da ação", async ({ page }) => {
      const medidas = await page.locator(".amostra-bloco-cheio").evaluate((el) => {
        const bloco = el.getBoundingClientRect();
        const contador = el.querySelector(".bloco-contador")?.getBoundingClientRect();
        const progresso = el.querySelector("progress")?.getBoundingClientRect();
        const acao = el.querySelector(".botao-icone")?.getBoundingClientRect();
        return {
          contadorFim: (contador?.right ?? 0) - bloco.left,
          progressoInicio: (progresso?.left ?? 0) - bloco.left,
          ateAcao: (acao?.left ?? 0) - (progresso?.right ?? 0),
        };
      });
      expect(medidas).toEqual({ contadorFim: 514, progressoInicio: 527, ateAcao: 21 });
    });

    test("COR4 · 3-35: busca e primeiro item do menu", async ({ page }) => {
      const medidas = await page.locator(".vitrine > .menu").evaluate((el) => {
        const menu = el.getBoundingClientRect();
        const busca = el.querySelector('input[type="search"]')?.getBoundingClientRect();
        const item = el.querySelector(".menu-item")?.getBoundingClientRect();
        return {
          buscaX: (busca?.left ?? 0) - menu.left,
          buscaY: (busca?.top ?? 0) - menu.top,
          itemY: (item?.top ?? 0) - menu.top,
        };
      });
      expect(medidas).toEqual({ buscaX: 16, buscaY: 83, itemY: 139 });
    });

    test("COR4 · v05 addTask/field e foot: campo e salvar", async ({ page }) => {
      await page.getByRole("button", { name: "Criar tarefa" }).first().click();
      const medidas = await page.getByRole("dialog", { name: "Nova tarefa" }).evaluate((el) => {
        const dialogo = el.getBoundingClientRect();
        return {
          campoY: (el.querySelector("input")?.getBoundingClientRect().top ?? 0) - dialogo.top,
          salvarDireita:
            dialogo.right -
            (el.querySelector(".dialogo-salvar")?.getBoundingClientRect().right ?? 0),
        };
      });
      expect(medidas).toEqual({ campoY: 111, salvarDireita: 24 });
    });

    test("COR4 · P08: sucesso e atenção têm cartões separados e ícones", async ({ page }) => {
      for (const nome of ["Sucesso", "Atenção"]) {
        const cartao = page
          .locator(".tela-estado")
          .filter({ has: page.getByRole("heading", { name: nome, exact: true }) });
        await expect(cartao).toHaveCount(1);
        await expect(cartao.locator(":scope > svg")).toHaveCount(1);
      }
      await expect(page.getByRole("heading", { name: "Sucesso e atenção" })).toHaveCount(0);
    });

    test("COR4 · busca 3-35: contraste da borda com o Menu externo sem arredondar", async ({
      page,
    }) => {
      const valores = await page.locator("#busca-menu").evaluate((el) => {
        const rgb = (valor: string) => (valor.match(/[\d.]+/g) ?? []).map(Number);
        const luminancia = (cor: number[]) =>
          cor.slice(0, 3).reduce((soma, canal, i) => {
            const x = canal / 255;
            return (
              soma +
              (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4) *
                ([0.2126, 0.7152, 0.0722][i] ?? 0)
            );
          }, 0);
        const razao = (a: string, b: string) => {
          const [maior = 0, menor = 0] = [luminancia(rgb(a)), luminancia(rgb(b))].sort(
            (x, y) => y - x,
          );
          return (maior + 0.05) / (menor + 0.05);
        };
        const estilo = getComputedStyle(el);
        const menu = el.closest(".menu");
        return {
          dentro: razao(estilo.borderColor, estilo.backgroundColor),
          fora: razao(estilo.borderColor, getComputedStyle(menu as Element).backgroundColor),
        };
      });
      // Em Papel e anil, a borda também passa de 3 contra o interior do campo.
      expect(valores.dentro).toBeGreaterThanOrEqual(3);
      expect(valores.fora).toBeGreaterThanOrEqual(3);
    });
  });
}
