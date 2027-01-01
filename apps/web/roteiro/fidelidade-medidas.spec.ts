import { randomBytes } from "node:crypto";
import { lerProduto } from "@app/base/produto";
import { botaoDeCriar, preencherCadastro } from "./cadastro-pela-tela.ts";
import { expect, passarPelaConfiguracao, test } from "./casca.ts";

const perto = (medido: number | undefined, esperado: number) =>
  expect(medido).toBeCloseTo(esperado, 0);

test("Tarefas herda a tipografia de página da base", async ({ page, app, casca }) => {
  test.skip(casca !== "memoria", "A conta sintética permite abrir a lista diretamente.");
  await app.abrir();
  await page.goto("/tarefas");
  const titulo = page.getByRole("heading", { level: 1, name: "Tarefas", exact: true });
  await expect(titulo).toHaveCSS("font-family", /^(["']?)IBM Plex Sans Condensed\1(?:,|$)/);
  await expect(titulo).toHaveCSS("font-size", "30px");
  await expect(titulo).toHaveCSS("line-height", "36px");
});

test("menu usa assinatura, ícones e rodapé nas medidas aprovadas", async ({ page, app, casca }) => {
  test.skip(casca !== "memoria", "A conta sintética permite conferir o avatar.");
  await page.setViewportSize({ width: 1440, height: 900 });
  await app.abrir();
  // A Cápsula usa o ícone inteiro, sem recortar a assinatura.
  const gatilho = page.getByRole("button", { name: "Abrir menu", exact: true });
  const assinatura = page.getByRole("img", { name: lerProduto().nome, exact: true });
  const marca = await assinatura.boundingBox();
  perto(marca?.width, 32);
  perto(marca?.height, 32);
  perto((await gatilho.locator(".menu-marca").boundingBox())?.width, 32);
  const conta = page.getByRole("link", { name: /minha conta/i });
  const avatar = await conta.locator(".conta-avatar").boundingBox();
  perto(avatar?.width, 38);
  perto(avatar?.height, 38);
  perto(avatar?.x, 31);
  perto((await conta.boundingBox())?.height, 44);
  await gatilho.click();
  await expect(assinatura).toBeVisible();
  const expanded = await assinatura.boundingBox();
  perto(expanded?.width, 32);
  perto(expanded?.height, 32);
  const tarefas = page.getByRole("link", { name: "Tarefas", exact: true });
  const cores = await tarefas.locator("svg").evaluate((icone) => ({
    icone: getComputedStyle(icone).color,
    texto: getComputedStyle(icone.closest("a") as Element).color,
  }));
  expect(cores.icone).toBe(cores.texto);
  const caixa = await conta.boundingBox();
  perto(caixa?.x, 25);
  perto(caixa?.width, 272);
  perto(caixa?.height, 56);
  const nome = await conta.locator(".conta-rodape-texto > span").first().boundingBox();
  const subtitulo = await conta.locator(".conta-rodape-subtitulo").boundingBox();
  perto(nome?.x, 80);
  perto(nome?.width, 109);
  perto(nome?.height, 19);
  perto((subtitulo?.y ?? 0) - (nome?.y ?? 0), 22);
  const ajustes = await conta.locator(".conta-ajustes").boundingBox();
  perto(ajustes?.width, 18);
  perto(ajustes?.height, 18);

  // A assinatura completa segue a proporção da arte no Índice fixo e no painel do celular.
  await page.getByRole("button", { name: "Fixar menu", exact: true }).click();
  await expect(page.getByRole("button", { name: "Desafixar menu", exact: true })).toBeEnabled();
  await assinatura.evaluate((img: HTMLImageElement) => img.decode());
  const fixed = await assinatura.boundingBox();
  perto(fixed?.width, 147);
  perto(fixed?.height, (147 * 44) / 187.5);
  await page.setViewportSize({ width: 390, height: 844 });
  await gatilho.click();
  await expect(page.getByRole("textbox", { name: "Ir para uma área" })).toBeVisible();
  const ampla = await assinatura.boundingBox();
  perto(ampla?.width, 166);
  perto(ampla?.height, (166 * 44) / 187.5);
});
for (const largura of [1280, 1440, 1728]) {
  test(`a conta é centralizada na Cápsula sem o antigo divisor de 174 px em ${largura}`, async ({
    page,
    app,
  }) => {
    await page.setViewportSize({ width: largura, height: 900 });
    await app.abrir();
    await expect(page.locator(".conta-rodape-subtitulo")).toBeAttached();
    const rodape = await page.locator(".menu-conta").evaluate((el) => {
      const r = el.getBoundingClientRect();
      return {
        centro: r.x + r.width / 2,
        largura: r.width,
        divisor: getComputedStyle(el, "::before").display,
      };
    });
    expect(rodape).toEqual({ centro: 50, largura: 62, divisor: "none" });
  });
}

// Com 96 px reservados à Cápsula, o conteúdo começa 120 px antes.
test("cabeçalho com controles da imagem e primeira linha do panorama", async ({
  page,
  app,
  casca,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await app.abrir();
  // O quadro é o do Painel sem o aviso de e-mail, que toda conta nova vê até confirmar. Antes de
  // o React ligar, o clique que o dispensa não faz nada.
  if (casca === "next") await expect(page.locator("html[data-vigia]")).toBeAttached();
  const aviso = page.getByRole("region", { name: "E-mail não confirmado" });
  await aviso.getByRole("button", { name: "Dispensar aviso" }).click();
  await expect(aviso).toHaveCount(0);
  await expect(page.getByText("Carregando prioridades…")).toHaveCount(0);
  const cabecalho = page.locator(".painel-cabecalho");
  await expect(cabecalho.locator("h1 span").first()).toBeVisible();
  await expect(cabecalho.locator("p").first()).toBeVisible();
  const faixa = await cabecalho.boundingBox();
  const foto = await cabecalho.locator("img").boundingBox();
  const bloco = await page.locator(".projetos-do-painel").boundingBox();
  const data = await cabecalho.locator("p").boundingBox();
  const saudacao = await cabecalho.locator("h1").boundingBox();
  const perfil = await cabecalho.getByRole("button", { name: /^Escolher perfil:/ }).boundingBox();
  // A faixa agora se dissolve no fundo antes da linha de Projetos.
  // Perfil, personalização e imagem ocupam a primeira linha, com margem de 32 px.
  perto(faixa?.height, 160);
  perto(foto?.height, 198);
  perto(perfil?.x, 128);
  perto(perfil?.y, 12);
  perto(saudacao?.y, 60);
  perto(bloco?.x, 128);
  perto(bloco?.y, 160);
  perto(data?.x, 128);
  perto(data?.y, 100);
  const mascara = await cabecalho.locator("img").evaluate((el) => getComputedStyle(el).maskImage);
  expect(mascara).toContain("linear-gradient");
});

test("o Timbro fica sem disco, com o alvo inteiro e foco de teclado", async ({
  page,
  app,
  casca,
  browserName,
}) => {
  await app.abrir();
  const botao = page.getByRole("button", { name: "Perguntar ao Timbro" });
  await expect(botao).toBeVisible();
  await expect(botao).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(botao).toHaveCSS("border-width", "0px");
  await expect(botao).toHaveCSS("box-shadow", "none");
  expect(await botao.boundingBox()).toMatchObject({ width: 56, height: 56 });
  const imagem = botao.locator("img");
  await expect(imagem).toHaveCSS("width", "48px");
  await expect(imagem).toHaveCSS("height", "48px");
  await expect(imagem).toHaveAttribute("alt", "");
  await expect.poll(() => imagem.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(48);
  // A sessão da web precisa ter ligado os controles antes de navegar por Tab.
  if (casca === "next") await expect(page.locator("html[data-vigia]")).toBeAttached();
  await botao.focus();
  await expect(botao).toBeFocused();
  // No Safari, Opção inclui os botões no percurso do teclado.
  const opcao = browserName === "webkit" ? "Alt+" : "";
  await page.keyboard.press(`${opcao}Shift+Tab`);
  await expect(botao).not.toBeFocused();
  await page.keyboard.press(`${opcao}Tab`);
  await expect(botao).toBeFocused();
  await expect(botao).toHaveCSS("outline-style", "solid");

  await page.setViewportSize({ width: 390, height: 844 });
  const seta = await page.locator(".projetos-do-painel .bloco-acao button").boundingBox();
  const timbro = await botao.boundingBox();
  if (!seta || !timbro) throw new Error("Falta a ação de Projetos ou o Timbro.");
  expect(seta.x + seta.width).toBeLessThan(timbro.x);
});

test("Ajustes preserva posição e cabeçalho do perfil", async ({ page, app }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await app.abrir();
  await page.getByRole("link", { name: /minha conta/i }).click();
  const titulo = await page.getByRole("heading", { name: "Ajustes", exact: true }).boundingBox();
  await expect(page.getByText("Conta e preferências")).toHaveCount(0);
  const bloco = page.locator(".conta-identidade");
  const caixa = await bloco.boundingBox();
  const tituloPerfil = await bloco.getByRole("heading", { name: "Meu perfil" }).boundingBox();
  const icone = await bloco.locator("header svg").boundingBox();
  perto(titulo?.x, 130);
  perto(titulo?.y, 26);
  perto(titulo?.height, 36);
  expect(await page.locator(".ajustes-lista").boundingBox()).toMatchObject({
    x: 130,
    y: 88,
    width: 442,
  });
  perto(caixa?.x, 596);
  perto(caixa?.y, 88);
  perto(caixa?.width, 690);
  perto(tituloPerfil?.x, 653);
  perto(tituloPerfil?.y, 109);
  perto(icone?.x, 621);
  perto(icone?.y, 114);
  perto(icone?.width, 20);
  const linhas = bloco.locator("dt .icone");
  await expect(linhas).toHaveCount(3);
  for (const item of await linhas.all()) perto((await item.boundingBox())?.x, 621);
  const aparencia = page.locator(".conta-aparencia");
  await expect(aparencia.getByRole("heading", { name: "Aparência" })).toBeVisible();
  expect(await aparencia.boundingBox()).toMatchObject({ x: 596, width: 690 });
  await expect(aparencia.getByRole("combobox", { name: "Tema" })).toHaveCSS("min-height", "44px");
  const personalizar = await page
    .getByRole("button", { name: "Personalizar", exact: true })
    .boundingBox();
  perto(personalizar?.y, 24);
  perto(personalizar?.width, 177);
  perto(personalizar?.height, 40);
  perto((await aparencia.boundingBox())?.y, (caixa?.y ?? 0) + (caixa?.height ?? 0) + 24);
  await page.locator("#abrir-ajustes-perfil").click();
  const links = page.locator(".conta-atalhos");
  await expect(links.getByRole("heading", { name: "Links do Painel" })).toBeVisible();
  const perfil = await bloco.boundingBox();
  perto((await links.boundingBox())?.y, (perfil?.y ?? 0) + (perfil?.height ?? 0) + 24);
});

const NOME = "Pessoa Sintética de Nome Muito Comprido";

test("contador e trilha seguem as medidas com um, dois e três algarismos", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "memoria", "As tarefas sintéticas são da casca em memória.");
  await page.setViewportSize({ width: 1440, height: 900 });
  await app.abrir();
  const link = page.getByRole("navigation").getByRole("link", { name: /Tarefas/ });
  await expect(link.locator(".menu-contador")).toHaveCount(0);
  await page.evaluate(() => {
    for (let i = 0; i < 1; i++) window.memoria.tarefaDeOntem(`Tarefa sintética ${i}`);
  });
  await page.reload();
  for (const quantidade of [1, 12, 123]) {
    if (quantidade > 1) {
      await page.evaluate(
        ({ inicio, fim }) => {
          for (let i = inicio; i < fim; i++) window.memoria.tarefaDeOntem(`Tarefa sintética ${i}`);
        },
        { inicio: quantidade === 12 ? 1 : 12, fim: quantidade },
      );
      await page.reload();
    }
    const contador = link.locator(".menu-contador");
    await expect(contador).toHaveText(String(quantidade));
    const medidas = await contador.evaluate((el) => {
      const caixa = el.getBoundingClientRect();
      const estilo = getComputedStyle(el);
      const faixa = document.createRange();
      faixa.selectNodeContents(el);
      return {
        x: caixa.x,
        largura: caixa.width,
        altura: caixa.height,
        textoDireita: faixa.getBoundingClientRect().right,
        fonte: `${estilo.fontWeight} ${estilo.fontSize}/${estilo.lineHeight}`,
        cor: estilo.color,
        larguraTexto: faixa.getBoundingClientRect().width,
      };
    });
    expect(medidas.largura).toBeGreaterThanOrEqual(19);
    expect(medidas.largura).toBeGreaterThanOrEqual(medidas.larguraTexto);
    perto(medidas.altura, 18);
    perto(medidas.textoDireita, 75);
    expect(medidas.fonte).toBe("600 13px/18px");
    expect(medidas.cor).toBe("rgb(88, 91, 98)");
    await page.evaluate(() => document.documentElement.setAttribute("data-mc-theme", "grafite"));
    await expect(contador).toHaveCSS("color", "rgb(188, 189, 197)");
    await page.evaluate(() => document.documentElement.setAttribute("data-mc-theme", "claro"));
    const trilha = page.locator(".tarefas-de-hoje progress");
    const relacao = await trilha.evaluate((el) => ({
      y: el.getBoundingClientRect().y - (el.closest("section")?.getBoundingClientRect().y ?? 0),
      altura: el.getBoundingClientRect().height,
    }));
    // A trilha de 5 px fica no cabeçalho compacto do panorama.
    perto(relacao.y, 25);
    perto(relacao.altura, 5);
    for (const [tema, cor] of [
      ["claro", "rgb(241, 243, 250)"],
      ["grafite", "rgb(48, 53, 72)"],
    ] as const) {
      await page.evaluate(
        (valor) => document.documentElement.setAttribute("data-mc-theme", valor),
        tema,
      );
      await expect(trilha).toHaveCSS("background-color", cor);
      const imagem = (await trilha.screenshot()).toString("base64");
      const pixel = await page.evaluate(async (dados) => {
        const imagem = new Image();
        imagem.src = `data:image/png;base64,${dados}`;
        await imagem.decode();
        const canvas = document.createElement("canvas");
        canvas.width = imagem.width;
        canvas.height = imagem.height;
        const contexto = canvas.getContext("2d");
        if (!contexto) throw new Error("Canvas indisponível.");
        contexto.drawImage(imagem, 0, 0);
        return Array.from(
          contexto.getImageData(Math.floor(imagem.width / 2), Math.floor(imagem.height / 2), 1, 1)
            .data,
        ).slice(0, 3);
      }, imagem);
      expect(`rgb(${pixel.join(", ")})`).toBe(cor);
      if (quantidade === 1) {
        // Com tarefa atrasada, o Seu dia fica antes do bloco: a trilha se acha onde ela está.
        await expect(page.getByText("Carregando prioridades…")).toHaveCount(0);
        const caixa = await trilha.boundingBox();
        if (!caixa) throw new Error("Trilha ausente.");
        const captura = (await page.screenshot()).toString("base64");
        const linhas = await page.evaluate(
          async ({ dados, x, y }) => {
            const imagem = new Image();
            imagem.src = `data:image/png;base64,${dados}`;
            await imagem.decode();
            const canvas = document.createElement("canvas");
            canvas.width = imagem.width;
            canvas.height = imagem.height;
            const contexto = canvas.getContext("2d");
            if (!contexto) throw new Error("Canvas indisponível.");
            contexto.drawImage(imagem, 0, 0);
            const escala = imagem.width / innerWidth;
            return Array.from({ length: 6 * escala }, (_, i) =>
              Array.from(
                contexto.getImageData(Math.floor(x * escala), Math.floor(y * escala) + i, 1, 1)
                  .data,
              ).slice(0, 3),
            );
          },
          { dados: captura, x: caixa.x + caixa.width / 2, y: Math.round(caixa.y) },
        );
        const canais = (cor.match(/\d+/g) ?? []).map(Number);
        const escala = linhas.length / 6;
        for (const linha of linhas.slice(0, 5 * escala)) expect(linha).toEqual(canais);
        for (const linha of linhas.slice(5 * escala)) expect(linha).not.toEqual(canais);
      }
    }
    await page.evaluate(() => document.documentElement.setAttribute("data-mc-theme", "claro"));
  }
});

test("primeiro acesso usa cabeçalho do painel e preserva nome longo", async ({ page, casca }) => {
  test.skip(casca !== "next", "O cadastro é da casca web.");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/criar-conta");
  const consultas: string[] = [];
  page.on("request", (pedido) => {
    if (/\/api\/v1\/consultas\/(minhaConta|tarefasDeHoje)/.test(pedido.url()))
      consultas.push(pedido.url());
  });
  await preencherCadastro(page, {
    nome: NOME,
    email: `${randomBytes(6).toString("hex")}@exemplo.invalid`,
    senha: `cavalo-${randomBytes(6).toString("hex")}`,
  });
  await botaoDeCriar(page).click();
  await expect(page).toHaveURL(/primeiro-acesso$/);
  await passarPelaConfiguracao(page);
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  const conta = page.getByRole("link", { name: `${NOME} — Minha conta` });
  await expect(conta).toBeVisible();
  const nome = conta.locator(".conta-rodape-texto > span").first();
  const caixa = await nome.boundingBox();
  const rodape = await conta.boundingBox();
  const subtitulo = await conta.locator(".conta-rodape-subtitulo").boundingBox();
  const icone = await conta.locator(".conta-ajustes").boundingBox();
  perto(rodape?.height, 56);
  perto((subtitulo?.y ?? 0) - (rodape?.y ?? 0), 30);
  perto(icone?.x, 191);
  perto(caixa?.x, 80);
  perto((caixa?.y ?? 0) - (rodape?.y ?? 0), 8);
  perto(caixa?.width, 109);
  perto(caixa?.height, 19);
  await expect(nome).toHaveCSS("text-overflow", "ellipsis");
  expect(await nome.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  await expect(page.locator(".painel-cabecalho img")).toBeVisible();
  await expect(page.locator(".painel-cabecalho h1")).toContainText("Pessoa");
  expect(consultas).toEqual([]);
  await expect(page.getByRole("link", { name: "Painel", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  // O nome longo não empurra o sino nem "Capturar": os dois seguem no canto do cabeçalho.
  const acoes = page.locator(".painel-acoes");
  await expect(acoes.getByRole("button")).toHaveCount(2);
  const canto = await acoes.boundingBox();
  // O topo do panorama reserva 12 px antes dos controles e 30 acima das ações.
  perto(canto?.y, 42);
  perto((canto?.x ?? 0) + (canto?.width ?? 0), 1408);
  // Faixa de 160 px com 30 px de sobreposição dos blocos do primeiro acesso.
  perto((await page.locator(".painel-cabecalho").boundingBox())?.height, 160);
  perto((await page.locator(".primeiro-registro").boundingBox())?.y, 130);
  perto((await page.locator(".primeira-previa").boundingBox())?.y, 130);
  for (const [largura, altura] of [
    [390, 844],
    [320, 844],
    [320, 568],
  ] as const) {
    await page.setViewportSize({ width: largura, height: altura });
    const campo = await page.getByLabel("Título da tarefa").boundingBox();
    const botao = await page.getByRole("button", { name: "Salvar no painel" }).boundingBox();
    expect(campo?.y).toBeGreaterThanOrEqual(0);
    const fim = (botao?.y ?? altura) + (botao?.height ?? 0);
    console.log(`Primeiro acesso ${largura}x${altura}: campo y=${campo?.y}, fim do botão y=${fim}`);
    if (altura === 844) expect(fim).toBeLessThanOrEqual(altura);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await conta.click();
  await expect(page.locator(".conta-perfil").getByText(NOME, { exact: true })).toBeVisible();
});
