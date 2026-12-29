/** Provas da revisão: perfil salvo ao abrir, foto real no editor do topo e contraste da segunda gravura. */
import { fileURLToPath } from "node:url";
import { expect, test } from "./casca.ts";

const imagem = fileURLToPath(new URL("../tests/fixtures/imagem-larga.png", import.meta.url));

for (const caso of ["lenta", "com falha"] as const) {
  test(`R1 quem já arrumou o Painel não vê a disposição nova com a leitura ${caso}`, async ({
    page,
    app,
    casca,
  }) => {
    test.skip(casca !== "next", "Usa a rede da casca web.");
    await page.setViewportSize({ width: 1440, height: 900 });
    await app.abrir();
    await expect(page.locator(".painel.panorama")).toBeVisible();
    await page.getByRole("button", { name: "Personalizar painel" }).click();
    const janela = page.getByRole("dialog", { name: "Personalizar painel" });
    await janela.getByRole("button", { name: "Descer Tarefas de hoje" }).click();
    await janela.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(janela).toHaveCount(0);
    await expect(page.locator(".painel.panorama")).toHaveCount(0);
    await page.addInitScript(() => {
      const visto: string[] = [];
      Object.assign(window, { visto });
      new MutationObserver(() => {
        const painel = document.querySelector(".painel");
        if (!painel) return;
        const agora = `${painel.classList.contains("panorama") ? "nova" : "salva"}:${[
          ...painel.querySelectorAll("[data-bloco]"),
        ]
          .map((bloco) => bloco.getAttribute("data-bloco"))
          .join(",")}`;
        if (visto.at(-1) !== agora) visto.push(agora);
      }).observe(document, { childList: true, subtree: true, attributes: true });
    });
    await page.route("**/api/v1/consultas/perfisDoPainel*", async (rota) => {
      if (caso === "com falha") return rota.fulfill({ status: 503, json: { error: { code: "indisponivel", message: "Falha de prova." } } });
      await new Promise((pronto) => setTimeout(pronto, 1500));
      await rota.continue();
    });
    await page.reload();
    await expect(page.locator("[data-bloco]").first()).toBeVisible();
    await page.waitForTimeout(3000);
    const visto = await page.evaluate(() => (window as unknown as { visto: string[] }).visto);
    console.log(`R1 ${caso}`, JSON.stringify(visto));
    expect(visto.filter((item) => item.startsWith("nova")), JSON.stringify(visto)).toEqual([]);
  });
}

test("R2 foto real no editor do topo: envia, recarrega, troca, volta e apaga", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "Usa a guarda privada de arquivos da casca web.");
  test.slow();
  await app.abrir();
  const topo = page.locator(".painel-topo");
  const abrir = async () => {
    await page.getByRole("button", { name: "Imagem do topo", exact: true }).click();
    const janela = page.getByRole("dialog", { name: "Imagem do topo" });
    await expect(janela).toBeVisible();
    return janela;
  };
  let janela = await abrir();
  await janela.getByLabel("Escolher imagem JPEG ou PNG").setInputFiles(imagem);
  await expect(janela.locator(".topo-previa img")).toBeVisible();
  await janela.getByRole("slider").press("ArrowRight");
  await janela.getByRole("button", { name: "Aplicar" }).click();
  await expect(janela).toHaveCount(0, { timeout: 30_000 });
  await expect(topo).toHaveAttribute("data-imagem", "foto_propria");
  await page.reload();
  await expect(topo).toHaveAttribute("data-imagem", "foto_propria");
  await expect(topo.locator("img")).toHaveAttribute("src", /^(blob|data):/);
  janela = await abrir();
  await janela.getByRole("button", { name: "Gravura 2" }).click();
  await janela.getByRole("button", { name: "Aplicar" }).click();
  await expect(topo).toHaveAttribute("data-imagem", "gravura_2");
  await page.reload();
  await expect(topo).toHaveAttribute("data-imagem", "gravura_2");
  janela = await abrir();
  await janela.getByRole("button", { name: "Foto própria" }).click();
  await expect(janela.locator(".topo-previa img")).toBeVisible();
  await janela.getByRole("button", { name: "Aplicar" }).click();
  await expect(topo).toHaveAttribute("data-imagem", "foto_propria");
  janela = await abrir();
  await janela.getByRole("button", { name: "Apagar foto" }).click();
  await janela.getByRole("button", { name: "Confirmar exclusão" }).click();
  await expect(topo).toHaveAttribute("data-imagem", "gravura_1");
  await page.reload();
  await expect(topo).toHaveAttribute("data-imagem", "gravura_1");
});

for (const tema of ["light", "dark"] as const)
  for (const largura of [320, 390, 1000, 1440])
    test(`R3 contraste da segunda gravura em ${largura} ${tema}`, async ({ page, app, casca }) => {
      test.skip(casca !== "memoria", "A pessoa sintética está em memória.");
      await page.setViewportSize({ width: largura, height: 900 });
      await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
      await app.abrir();
      await page.goto("/?panorama=completo");
      await expect(page.locator(".painel.panorama")).toBeVisible();
      await page.getByRole("button", { name: "Imagem do topo", exact: true }).click();
      const janela = page.getByRole("dialog", { name: "Imagem do topo" });
      await janela.getByRole("button", { name: "Gravura 2" }).click();
      await janela.getByRole("button", { name: "Aplicar" }).click();
      const topo = page.locator(".painel-topo");
      await expect(topo).toHaveAttribute("data-imagem", "gravura_2");
      await expect(janela).toHaveCount(0);
      await topo.locator("img").evaluate((el) => (el as HTMLImageElement).decode());
      await page.evaluate(() => scrollTo(0, 0));
      const areas = await topo.evaluate((raiz) =>
        ["h1", "p"].map((nome) => {
          const texto = raiz.querySelector(`${nome} span`) as HTMLElement;
          const caixa = texto.getBoundingClientRect();
          const cor = getComputedStyle(texto).color;
          texto.style.visibility = "hidden";
          return { x: caixa.x, y: caixa.y, w: caixa.width, h: caixa.height, cor };
        }),
      );
      const dados = (await page.screenshot({ animations: "disabled" })).toString("base64");
      const minimos = await page.evaluate(
        async ({ dados, areas }) => {
          const img = new Image();
          img.src = `data:image/png;base64,${dados}`;
          await img.decode();
          const tela = document.createElement("canvas");
          tela.width = img.width;
          tela.height = img.height;
          const ctx = tela.getContext("2d");
          if (!ctx) throw new Error("Sem canvas");
          ctx.drawImage(img, 0, 0);
          const e = img.width / innerWidth;
          const lum = (c: number[]) =>
            c.slice(0, 3).reduce((s, v, i) => {
              const x = v / 255;
              return s + (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4) * ([0.2126, 0.7152, 0.0722][i] ?? 0);
            }, 0);
          return areas.map((a) => {
            const tinta = lum((a.cor.match(/\d+/g) ?? []).map(Number));
            const px = ctx.getImageData(a.x * e, a.y * e, Math.max(1, a.w * e), Math.max(1, a.h * e)).data;
            let menor = 99;
            for (let i = 0; i < px.length; i += 4) {
              const f = lum([px[i] ?? 0, px[i + 1] ?? 0, px[i + 2] ?? 0]);
              menor = Math.min(menor, (Math.max(tinta, f) + 0.05) / (Math.min(tinta, f) + 0.05));
            }
            return menor;
          });
        },
        { dados, areas },
      );
      console.log("R3", tema, largura, JSON.stringify(minimos));
      for (const valor of minimos) expect(valor, JSON.stringify(minimos)).toBeGreaterThanOrEqual(4.5);
    });

test("R4 marca que falha depois de sair de Hábitos avisa, na casca web", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "Usa a rede da casca web.");
  await app.abrir();
  await page.goto("/habitos");
  await page.getByRole("button", { name: "Novo hábito", exact: true }).first().click();
  const janela = page.getByRole("dialog", { name: "Novo hábito" });
  await janela.getByLabel("Nome do hábito").fill("Hábito de prova");
  await janela.getByLabel("Meta semanal").selectOption("3");
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela).toHaveCount(0);
  await page.route("**/api/v1/comandos", async (rota) => {
    await new Promise((pronto) => setTimeout(pronto, 2000));
    await rota.fulfill({ status: 500, json: { error: { code: "interno", message: "Falha de prova." } } });
  });
  await page.getByRole("button", { name: /^Hábito de prova, .*hoje$/ }).click();
  await page.getByRole("link", { name: "Tarefas" }).first().click();
  await expect(page.getByRole("heading", { name: "Tarefas", level: 1 })).toBeVisible();
  const aviso = page.locator("#aviso-marca-habito");
  await expect(aviso).toBeVisible({ timeout: 20_000 });
  await expect(aviso).not.toContainText("Hábito de prova");
});

test("R5 quem tem contraste baixo no Painel vazio claro", async ({ page, app }) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await app.abrir();
  await expect(page.locator(".painel.panorama")).toBeVisible();
  await page.waitForTimeout(1500);
  const achados = await page.evaluate(() => {
    const saida: unknown[] = [];
    const andar = document.createTreeWalker(document.querySelector("main") ?? document.body, NodeFilter.SHOW_TEXT);
    while (andar.nextNode()) {
      const pai = andar.currentNode.parentElement;
      const texto = andar.currentNode.textContent?.trim();
      if (!pai || !texto) continue;
      const estilo = getComputedStyle(pai);
      const canais = (estilo.color.match(/[\d.]+/g) ?? []).map(Number);
      if (Math.min(...canais.slice(0, 3)) < 200) continue;
      const cadeia: string[] = [];
      for (let no: Element | null = pai; no && cadeia.length < 7; no = no.parentElement) {
        const e = getComputedStyle(no);
        cadeia.push(`${no.tagName.toLowerCase()}.${no.getAttribute("class") ?? ""}[fundo ${e.backgroundColor} img ${e.backgroundImage.slice(0, 60)} op ${e.opacity}]`);
      }
      const c = pai.getBoundingClientRect();
      saida.push({ texto, cor: estilo.color, caixa: [c.x, c.y, c.width, c.height].map(Math.round), cadeia });
    }
    return saida;
  });
  expect(achados, `R5 ${JSON.stringify(achados)}`).toEqual([]);
});
