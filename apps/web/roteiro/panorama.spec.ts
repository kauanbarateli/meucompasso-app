import type { Page } from "@playwright/test";
import { expect, test } from "./casca.ts";
import { semear } from "./habitos-dados.ts";

async function pronto(page: Page) {
  const aviso = page.getByRole("button", { name: "Dispensar aviso" });
  await expect(page.locator(".painel-topo p")).toBeVisible();
  if (await aviso.isVisible()) await aviso.click();
  await expect(page.locator(".painel.panorama")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}
async function foto(page: Page, estado: string, inteira = false) {
  const pasta = process.env.CAPTURAS_PAINEL;
  if (!pasta) return;
  const tema = await page.evaluate(() =>
    matchMedia("(prefers-color-scheme: dark)").matches ? "escuro" : "claro",
  );
  await page.screenshot({
    path: `${pasta}/${page.viewportSize()?.width}-${tema}-${estado}.png`,
    animations: "disabled",
    fullPage: inteira,
  });
}
test.beforeEach(async ({ page, casca }, info) => {
  test.skip(
    casca !== "memoria" || info.project.name.startsWith("mac-"),
    "Cenários isolados com dados de prova.",
  );
  await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
});
for (const tema of ["light", "dark"] as const) {
  test(
    "panorama com cinco blocos visíveis, sem rolagem lateral e sem valores ocultos no leitor " +
      tema,
    async ({ page, app }) => {
      await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
      await app.abrir();
      await app.tarefaDeOntem("Revisar o orçamento da oficina");
      await app.tarefaDeOntem("Separar material para o curso");
      await app.tarefaDeOntem("Conferir a entrega de sementes");
      await semear(page);
      await page.goto("/?panorama=completo");
      await pronto(page);
      const financeiro = page.locator('[data-bloco="financas"]');
      const orcamento = page.locator('[data-bloco="orcamento"]');
      await expect(page.locator(".habitos-andamento")).toBeVisible();
      await expect(page.getByText("O jardim dos ventos").first()).toBeVisible();
      for (const width of [1440, 390, 320, 375, 768, 1000, 1001, 1280, 1660]) {
        await page.setViewportSize({ width, height: 900 });
        await page.mouse.move(0, 0);
        await page.evaluate(() => document.fonts.ready);
        const resultado = await page.evaluate(() => ({
          largura: document.documentElement.scrollWidth,
          blocos: Array.from(document.querySelectorAll("[data-bloco]"))
            .slice(0, 5)
            .map((el) => ({
              nome: el.getAttribute("data-bloco"),
              fim: el.getBoundingClientRect().bottom,
              inicio: el.getBoundingClientRect().top,
            })),
        }));
        if (width === 390 || width === 1440) {
          await foto(page, "painel");
          await foto(page, "inteiro", true);
        }
        expect(resultado.largura).toBe(width);
        if (width === 1440) {
          expect(resultado.blocos.map((item) => item.nome)).toEqual([
            "projetos",
            "dia",
            "financas",
            "leitura-atual",
            "habitos",
          ]);
          if (process.env.CAPTURAS_PAINEL) console.log("MEDIDAS", JSON.stringify(resultado));
          for (const bloco of resultado.blocos)
            expect(bloco.fim, JSON.stringify(resultado)).toBeLessThanOrEqual(900);
        }
      }
      await expect(financeiro).toContainText("3.456,78");
      await expect(financeiro).toContainText("123,45");
      await expect(financeiro).toContainText("56,00");
      await expect(financeiro).toContainText("179,45");
      await expect(orcamento).toContainText("37%");
      await page.getByRole("button", { name: "Ocultar valores" }).click();
      await expect(page.getByRole("button", { name: "Mostrar valores" })).toBeVisible();
      for (const bloco of [financeiro, orcamento]) {
        await expect(bloco).not.toContainText(/3.456,78|123,45|56,00|179,45|37%|370,00|1.000,00/);
        expect(await bloco.ariaSnapshot()).not.toMatch(
          /3.456,78|123,45|56,00|179,45|37%|370,00|1.000,00/,
        );
      }
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await page.mouse.move(0, 0);
        await page.evaluate(() => scrollTo(0, 0));
        await foto(page, "privado", true);
      }
    },
  );
}
async function abrirEditor(page: Page) {
  await page.getByRole("button", { name: "Imagem do topo", exact: true }).click();
  const dialogo = page.getByRole("dialog", { name: "Imagem do topo" });
  await expect(dialogo).toBeVisible();
  return dialogo;
}
for (const tema of ["light", "dark"] as const) {
  test(`estados independentes e escolha da gravura em ${tema}`, async ({ page, app }) => {
    await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
    await app.abrir();
    await pronto(page);
    async function capturar(nome: string, inteira = true) {
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await page.mouse.move(0, 0);
        await page.evaluate(() => scrollTo(0, 0));
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        await foto(page, nome, inteira);
      }
    }
    await expect(page.getByText("Nenhum hábito ainda.").first()).toBeVisible();
    await capturar("vazio");
    await app.tarefaDeOntem("Visitar o viveiro");
    await semear(page);
    for (const estado of ["lento", "erro", "permissao", "desligado"]) {
      await page.goto(`/?panorama=${estado}`);
      await pronto(page);
      const livro = page.locator('[data-bloco="leitura-atual"]');
      await expect(page.locator(".habitos-andamento")).toBeVisible();
      await expect(page.getByRole("button", { name: /Pasta Pomar/ }).first()).toBeVisible();
      if (estado === "permissao") await expect(livro.getByText("Sem permissão")).toBeVisible();
      if (estado === "lento") await expect(livro).toContainText("Carregando leitura atual");
      if (estado === "erro") await expect(livro.getByText("Biblioteca indisponível")).toBeVisible();
      if (estado !== "desligado") await capturar(estado);
    }
    const topo = page.locator(".painel-topo");
    await page.evaluate(() =>
      document.documentElement.setAttribute("data-mc-sem-transparencia", ""),
    );
    await expect(topo.locator("h1")).toHaveCSS("background-color", /^rgb\(/);
    await capturar("solido");
    await page.evaluate(() =>
      document.documentElement.removeAttribute("data-mc-sem-transparencia"),
    );
    for (const [nome, formato] of [
      ["Gravura 2", "gravura_2"],
      ["Sem imagem", "sem_imagem"],
    ] as const) {
      const janela = await abrirEditor(page);
      await expect(janela.getByRole("button", { name: "Foto própria" })).toHaveCount(0);
      await janela.getByRole("button", { name: nome, exact: true }).click();
      await janela.getByRole("button", { name: "Aplicar" }).click();
      await expect(topo).toHaveAttribute("data-imagem", formato);
      await expect(janela).toHaveCount(0);
      await expect(page.locator(".topo-abrir")).toBeFocused();
      if (formato === "sem_imagem") await expect(topo.locator("img")).toHaveCount(0);
      await capturar(formato);
    }
  });
  test(`foto nova, zoom, setas, arraste e confirmação da exclusão em ${tema}`, async ({
    page,
    app,
  }) => {
    await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
    await app.abrir();
    await page.goto("/?panorama=completo");
    await pronto(page);
    const arquivo = await page.evaluate(() => {
      const tela = document.createElement("canvas");
      tela.width = 1800;
      tela.height = 720;
      const pincel = tela.getContext("2d");
      if (!pincel) throw new Error("Sem canvas");
      const cores = pincel.createLinearGradient(0, 0, 1800, 720);
      cores.addColorStop(0, "#092946");
      cores.addColorStop(0.6, "#f9905d");
      cores.addColorStop(1, "#829ef5");
      pincel.fillStyle = cores;
      pincel.fillRect(0, 0, 1800, 720);
      pincel.fillStyle = "#fff0b7";
      pincel.beginPath();
      pincel.arc(970, 360, 80, 0, 2 * Math.PI);
      pincel.fill();
      return tela.toDataURL();
    });
    let editor = await abrirEditor(page);
    for (const width of [320, 1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await editor.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      if (width !== 320) await foto(page, "editor");
    }
    const selecao = page.waitForEvent("filechooser");
    await editor.getByText("Foto própria").click();
    await (await selecao).setFiles({
      name: "amostra.png",
      mimeType: "image/png",
      buffer: Buffer.from(arquivo.slice(arquivo.indexOf(",") + 1), "base64"),
    });
    const zoom = editor.getByRole("slider");
    await zoom.press("ArrowRight");
    await expect(zoom).toHaveValue("1.05");
    const recorte = editor.getByRole("button", { name: "Reposicionar foto com as setas" });
    const imagem = recorte.locator("img");
    const antes = await imagem.getAttribute("style");
    await recorte.press("Shift+ArrowUp");
    await expect(imagem).not.toHaveAttribute("style", antes ?? "");
    const depois = await imagem.getAttribute("style");
    const caixa = await recorte.boundingBox();
    if (!caixa) throw new Error("Foto sem área");
    await page.mouse.move(caixa.x + 30, caixa.y + 10);
    await page.mouse.down();
    await page.mouse.move(caixa.x + 48, caixa.y + 28, { steps: 4 });
    await page.mouse.up();
    await expect(imagem).not.toHaveAttribute("style", depois ?? "");
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await foto(page, "recorte");
    }
    await page.evaluate(() => {
      const notas: string[] = [];
      const zero = performance.now();
      const nota = (t: string) => notas.push(`${Math.round(performance.now() - zero)}:${t}`);
      Object.assign(window, { notasDaSonda: notas });
      for (const tipo of ["pointerdown", "pointerup", "click"])
        document.addEventListener(
          tipo,
          (e) => {
            const alvo = e.target as HTMLElement;
            nota(`${tipo}>${alvo.tagName}.${alvo.className}/${(alvo.textContent ?? "").slice(0, 12)}`);
          },
          true,
        );
      const toBlob = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (cb, ...resto) {
        nota("toBlob");
        toBlob.call(
          this,
          (b) => {
            nota(`blob ${b?.size}`);
            cb(b);
          },
          ...resto,
        );
      };
      const cib = window.createImageBitmap.bind(window) as (f: File) => Promise<ImageBitmap>;
      window.createImageBitmap = (async (f: File) => {
        nota("bitmap");
        const b = await cib(f);
        nota("bitmap ok");
        return b;
      }) as typeof window.createImageBitmap;
      let ultimo = "";
      new MutationObserver(() => {
        const d = document.querySelector<HTMLDialogElement>("dialog.topo-janela");
        const agora = [
          document.querySelector(".painel-topo")?.getAttribute("data-imagem"),
          d ? `aberta=${d.open}` : "sem janela",
          d?.querySelector("[role=alert]")?.textContent ?? "",
          d?.querySelector("[role=status]")?.textContent ?? "",
        ].join("|");
        if (agora !== ultimo) nota(agora);
        ultimo = agora;
      }).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    });
    const inicio = Date.now();
    await editor.getByText("Aplicar", { exact: true }).click();
    const clicou = Date.now() - inicio;
    const topo = page.locator(".painel-topo");
    const chegou = await topo
      .and(page.locator('[data-imagem="foto_propria"]'))
      .waitFor({ timeout: 25_000 })
      .then(() => true, () => false);
    const total = Date.now() - inicio;
    const botao = page.locator("dialog.topo-janela button", { hasText: "Aplicar" });
    const lugar = chegou ? "" : JSON.stringify(await botao.boundingBox().catch(() => null));
    const notas = await page.evaluate(
      () => (window as unknown as { notasDaSonda: string[] }).notasDaSonda,
    );
    throw new Error(
      `SONDA ${chegou ? (total > 5000 ? "LENTA" : "ok") : "NUNCA"} total=${total} clique=${clicou} ${lugar} ${notas.join(" ; ")}`,
    );
    await expect(topo.locator("img")).toHaveAttribute("src", /^blob:/);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await foto(page, "foto");
    }
    editor = await abrirEditor(page);
    await editor.getByRole("button", { name: "Gravura 2" }).click();
    await editor.getByRole("button", { name: "Aplicar" }).click();
    await expect(topo).toHaveAttribute("data-imagem", "gravura_2");
    editor = await abrirEditor(page);
    await editor.getByRole("button", { name: "Foto própria" }).click();
    await expect(editor.locator(".topo-previa img")).toBeVisible();
    await editor.getByRole("button", { name: "Aplicar" }).click();
    await expect(topo).toHaveAttribute("data-imagem", "foto_propria");
    editor = await abrirEditor(page);
    await editor.getByText("Apagar foto").click();
    await editor.getByText("Voltar", { exact: true }).click();
    await expect(topo).toHaveAttribute("data-imagem", "foto_propria");
    await editor.getByText("Apagar foto").click();
    await editor.getByText("Confirmar exclusão").click();
    await expect(topo).toHaveAttribute("data-imagem", "gravura_1");
  });
}
test("em conflito o editor mostra a escolha do outro aparelho", async ({ page, app }) => {
  await app.abrir();
  await page.goto("/?panorama=conflito");
  await pronto(page);
  const editor = await abrirEditor(page);
  await editor.getByText("Gravura 2").click();
  await editor.getByText("Aplicar", { exact: true }).click();
  await expect(editor.getByText(/A imagem mudou/)).toBeVisible();
  await expect(editor.getByRole("button", { name: "Sem imagem" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("o editor trata a gravação na fila como salva ao trocar e apagar", async ({ page, app }) => {
  await app.abrir();
  await page.goto("/?panorama=fila");
  await pronto(page);
  const topo = page.locator(".painel-topo");
  let editor = await abrirEditor(page);
  await editor.getByRole("button", { name: "Gravura 2" }).click();
  await editor.getByRole("button", { name: "Aplicar" }).click();
  await expect(topo).toHaveAttribute("data-imagem", "gravura_2");
  await expect(topo.getByText(/Salvo neste Mac/)).toBeVisible();
  editor = await abrirEditor(page);
  await editor.getByText("Apagar foto").click();
  await editor.getByText("Confirmar exclusão").click();
  await expect(topo.getByText(/Salvo neste Mac/)).toBeVisible();
  await expect(topo).toHaveAttribute("data-imagem", "gravura_2");
  editor = await abrirEditor(page);
  await expect(editor.getByText("Apagar foto")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(".topo-abrir")).toBeFocused();
});
