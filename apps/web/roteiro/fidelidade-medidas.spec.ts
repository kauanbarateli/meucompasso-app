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
  const assinatura = page.getByRole("img", { name: lerProduto().nome, exact: true });
  await expect(assinatura).toBeVisible();
  const marca = await assinatura.boundingBox();
  perto(marca?.x, 21);
  perto(marca?.y, 23);
  perto(marca?.width, 170);
  perto(marca?.height, 35.2381);
  const tarefas = page.getByRole("link", { name: "Tarefas", exact: true });
  const cores = await tarefas.locator("svg").evaluate((icone) => {
    const prova = document.createElement("span");
    prova.style.color = "var(--mc-texto-apoio)";
    document.body.append(prova);
    const apoio = getComputedStyle(prova).color;
    prova.remove();
    return { icone: getComputedStyle(icone).color, apoio };
  });
  expect(cores.icone).toBe(cores.apoio);
  const conta = page.getByRole("link", { name: /minha conta/i });
  const caixa = await conta.boundingBox();
  perto(caixa?.x, 12);
  perto(caixa?.y, 827);
  perto(caixa?.width, 192);
  perto(caixa?.height, 56);
  const nome = await conta.locator(".conta-rodape-texto > span").first().boundingBox();
  const subtitulo = await conta.locator(".conta-rodape-subtitulo").boundingBox();
  perto(nome?.x, 67);
  perto(nome?.y, 835);
  perto(nome?.width, 109);
  perto(nome?.height, 19);
  perto(subtitulo?.y, 857);
  const avatar = await conta.locator(".conta-avatar").boundingBox();
  perto(avatar?.x, 21);
  perto(avatar?.y, 836);
  perto(avatar?.width, 38);
  perto(avatar?.height, 38);
  const ajustes = await conta.locator("svg").boundingBox();
  perto(ajustes?.x, 178);
  perto(ajustes?.y, 844);
  perto(ajustes?.width, 18);
});

for (const largura of [1280, 1440, 1728]) {
  test(`divisor da conta mede 174 pixels em ${largura}`, async ({ page, app }) => {
    await page.setViewportSize({ width: largura, height: 900 });
    await app.abrir();
    // Com o nome já lido, o rodapé tem a altura final, e o divisor, o lugar dele.
    await expect(page.locator(".conta-rodape-subtitulo")).toBeVisible();
    const divisor = await page.locator(".menu-conta").evaluate((elemento) => {
      const caixa = elemento.getBoundingClientRect();
      const estilo = getComputedStyle(elemento, "::before");
      return {
        x: caixa.left + Number.parseFloat(estilo.left),
        y: caixa.top + Number.parseFloat(estilo.top),
        largura: Number.parseFloat(estilo.width),
        recuoDireito: Number.parseFloat(estilo.right),
      };
    });
    expect(divisor).toEqual({ x: 20, y: 813, largura: 174, recuoDireito: 10 });
  });
}

test("cabeçalho mantém sobreposição e data na posição aprovada", async ({ page, app, casca }) => {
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
  const bloco = await page.locator(".tarefas-de-hoje").boundingBox();
  const data = await cabecalho.locator("p").boundingBox();
  const saudacao = await cabecalho.locator("h1").boundingBox();
  const perfil = await cabecalho.getByRole("button", { name: /^Escolher perfil:/ }).boundingBox();
  // O quadro 3-162 inclui os controles de perfil acima da saudação.
  perto(faixa?.height, 198);
  perto(foto?.height, 205);
  perto(perfil?.x, 250);
  perto(perfil?.y, 19);
  perto(saudacao?.y, 72);
  perto(bloco?.x, 250);
  perto(bloco?.y, 168);
  perto(data?.x, 252);
  // A linha do título passa de 46 para 36 px em Papel e anil.
  perto(data?.y, 112);
  const camadas = await cabecalho.evaluate(
    (elemento) => getComputedStyle(elemento, "::before").backgroundImage,
  );
  expect(camadas.match(/linear-gradient/g)).toHaveLength(2);
});

test("Ajustes preserva posição e cabeçalho do perfil", async ({ page, app }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await app.abrir();
  await page.getByRole("link", { name: /minha conta/i }).click();
  const titulo = await page.getByRole("heading", { name: "Ajustes", exact: true }).boundingBox();
  const apoio = await page.getByText("Conta e preferências").boundingBox();
  const bloco = page.locator(".conta-perfil");
  const caixa = await bloco.boundingBox();
  const tituloPerfil = await bloco.getByRole("heading", { name: "Meu perfil" }).boundingBox();
  const icone = await bloco.locator("header svg").boundingBox();
  perto(titulo?.x, 250);
  perto(titulo?.y, 23);
  perto(apoio?.x, 251);
  // O título de página em Plex passa de 40 para 36 px de altura.
  perto(apoio?.y, 63);
  perto(caixa?.x, 250);
  perto(caixa?.y, 109);
  perto(caixa?.width, 442);
  perto(tituloPerfil?.x, 303);
  perto(tituloPerfil?.y, 126.5);
  perto(icone?.x, 273);
  perto(icone?.y, 131);
  perto(icone?.width, 20);
  const personalizar = await page
    .getByRole("button", { name: "Personalizar", exact: true })
    .boundingBox();
  perto(personalizar?.y, 34);
  perto(personalizar?.width, 177);
  perto(personalizar?.height, 40);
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
    perto(medidas.textoDireita, 186);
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
    perto(relacao.y, 30);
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
  const conta = page.getByRole("link", { name: `${NOME} — Minha conta` });
  await expect(conta).toBeVisible();
  const nome = conta.locator(".conta-rodape-texto > span").first();
  const caixa = await nome.boundingBox();
  const rodape = await conta.boundingBox();
  const subtitulo = await conta.locator(".conta-rodape-subtitulo").boundingBox();
  const icone = await conta.locator(".conta-ajustes").boundingBox();
  perto(rodape?.height, 56);
  perto(subtitulo?.y, 857);
  perto(icone?.x, 178);
  perto(caixa?.x, 67);
  perto(caixa?.y, 835);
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
  perto(canto?.y, 24);
  perto((canto?.x ?? 0) + (canto?.width ?? 0), 1406);
  // Quadro 5-18: os blocos começam em 168, na faixa com perfis menos a sobreposição.
  perto((await page.locator(".primeiro-registro").boundingBox())?.y, 168);
  perto((await page.locator(".primeira-previa").boundingBox())?.y, 168);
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
