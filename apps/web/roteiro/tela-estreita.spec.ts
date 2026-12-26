import { expect, test } from "./casca.ts";

for (const largura of [320, 390, 719]) {
  test(`faixa superior e conteúdo sem corte em ${largura} px`, async ({ page, app }) => {
    await page.setViewportSize({ width: largura, height: 900 });
    await app.abrir();
    // O nome no rodapé e o aviso são o que se mede, e chegam depois da primeira pintura.
    await expect(page.locator(".conta-rodape-subtitulo")).toBeAttached();
    await expect(
      page.getByRole("status").filter({ hasText: "Esta janela é estreita" }),
    ).toBeVisible();
    const menu = page.locator("aside.menu");
    const principal = page.locator("main");
    const painel = page.getByRole("link", { name: "Painel", exact: true });
    const tarefas = page.getByRole("link", { name: "Tarefas", exact: true });
    const conta = page.getByRole("link", { name: /minha conta/i });
    const caixas = await Promise.all([
      menu.boundingBox(),
      principal.boundingBox(),
      painel.boundingBox(),
      tarefas.boundingBox(),
      conta.boundingBox(),
    ]);
    const [faixa, conteudo, p, t, c] = caixas;
    expect(faixa).not.toBeNull();
    expect(conteudo).not.toBeNull();
    expect(p).not.toBeNull();
    expect(t).not.toBeNull();
    expect(c).not.toBeNull();
    expect(faixa?.width).toBe(largura);
    expect(conteudo?.y).toBeGreaterThanOrEqual((faixa?.y ?? 0) + (faixa?.height ?? 0));
    expect(t?.x).toBeGreaterThan(p?.x ?? largura);
    expect(c?.x).toBeGreaterThan(t?.x ?? largura);
    const dimensoes = await page.evaluate(() => {
      const main = document.querySelector("main");
      const aviso = [...document.querySelectorAll<HTMLElement>('[role="status"]')].find((el) =>
        el.textContent?.includes("Esta janela é estreita"),
      );
      const texto = aviso?.querySelector("span");
      if (!main || !texto) throw new Error("Conteúdo ou aviso ausente.");
      return {
        janela: innerWidth,
        documento: document.documentElement.scrollWidth,
        largura: main.clientWidth,
        conteudo: main.scrollWidth,
        alturaTexto: texto.getBoundingClientRect().height,
        linha: parseFloat(getComputedStyle(texto).lineHeight),
      };
    });
    expect(dimensoes.documento).toBeLessThanOrEqual(dimensoes.janela);
    expect(dimensoes.conteudo).toBeLessThanOrEqual(dimensoes.largura);
    expect(dimensoes.alturaTexto).toBeLessThanOrEqual(dimensoes.linha * 2 + 1);
    const bloco = await page.locator(".tarefas-de-hoje").boundingBox();
    expect(bloco?.width).toBe(largura - 24);
    const adicionar = page.getByRole("button", { name: "Adicionar tarefa" }).first();
    await expect(adicionar).toBeVisible();
    const botao = await adicionar.boundingBox();
    expect((botao?.x ?? largura) + (botao?.width ?? largura)).toBeLessThanOrEqual(largura);
  });
}

test("em 720 px o menu segue lateral", async ({ page, app }) => {
  await page.setViewportSize({ width: 720, height: 900 });
  await app.abrir();
  const faixa = await page.locator("aside.menu").boundingBox();
  const conteudo = await page.locator("main").boundingBox();
  expect(faixa?.width).toBe(216);
  expect(conteudo?.x).toBe(216);
  expect(conteudo?.y).toBe(0);
});

test("faixa estreita mantém a ordem de navegação por teclado", async ({
  page,
  app,
  browserName,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await app.abrir();
  const painel = page.getByRole("link", { name: "Painel", exact: true });
  const tarefas = page.getByRole("link", { name: "Tarefas", exact: true });
  const conta = page.getByRole("link", { name: /minha conta/i });
  await painel.focus();
  const tecla = browserName === "webkit" ? "Alt+Tab" : "Tab";
  await page.keyboard.press(tecla);
  await expect(tarefas).toBeFocused();
  await page.keyboard.press(tecla);
  await expect(conta).toBeFocused();
});

test("bloco cheio em 320 mantém título, contador e ação dentro do cartão", async ({
  page,
  app,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await app.abrir();
  for (let i = 0; i < 12; i++) await app.tarefaDeOntem(`Tarefa sintética ${i + 1}`);
  await page.reload();
  const bloco = page.locator(".tarefas-de-hoje");
  await expect(bloco.getByRole("listitem")).toHaveCount(12);
  await expect(bloco.locator(".bloco-contador")).toHaveText("12 tarefas em aberto");
  const medidas = await bloco.evaluate((el) => {
    const cabecalho = el.querySelector<HTMLElement>(".bloco-cabecalho");
    const titulo = cabecalho?.querySelector<HTMLElement>("h3");
    const contador = cabecalho?.querySelector<HTMLElement>(".bloco-contador");
    const progresso = cabecalho?.querySelector<HTMLElement>("progress");
    const acao = cabecalho?.querySelector<HTMLElement>(".bloco-acao");
    if (!cabecalho || !titulo || !contador || !progresso || !acao)
      throw new Error("Cabeçalho incompleto");
    const medir = (alvo: HTMLElement) => {
      const r = alvo.getBoundingClientRect();
      return { x: r.x, y: r.y, direita: r.right, fim: r.bottom, altura: r.height };
    };
    return {
      caixa: medir(el as HTMLElement),
      cabecalho: medir(cabecalho),
      titulo: medir(titulo),
      contador: medir(contador),
      progresso: medir(progresso),
      acao: medir(acao),
      linha: Number.parseFloat(getComputedStyle(titulo).lineHeight),
      scroll: document.documentElement.scrollWidth,
    };
  });
  expect(medidas.titulo.altura).toBeLessThanOrEqual(medidas.linha + 1);
  for (const parte of [medidas.titulo, medidas.contador, medidas.progresso, medidas.acao]) {
    expect(parte.y).toBeGreaterThanOrEqual(medidas.caixa.y);
    expect(parte.fim).toBeLessThanOrEqual(medidas.cabecalho.fim);
    expect(parte.x).toBeGreaterThanOrEqual(medidas.caixa.x);
    expect(parte.direita).toBeLessThanOrEqual(medidas.caixa.direita);
  }
  expect(medidas.scroll).toBeLessThanOrEqual(320);
});
