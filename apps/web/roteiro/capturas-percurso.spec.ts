import { randomBytes, randomUUID } from "node:crypto";
import { capturarParaAprovacao, conferirPixelsDaCaptura } from "./capturas.ts";
import { expect, test } from "./casca.ts";
import { injetarEstilo } from "./estilo.ts";

const NOME = "Pessoa Sintética de Nome Muito Comprido";
// Em 1064 × 150 no Linux, um pixel da saudação em dark variou 6 níveis.
const DELTA_DO_PERCURSO = 8;
test.skip(
  ({ casca }) => process.env.CAPTURAS !== "1" || casca !== "next",
  "O cadastro usa a casca web.",
);

for (const tema of ["light", "dark"] as const) {
  test(`percurso com nome longo e contador em ${tema}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
    await page.goto("/criar-conta");
    await page.getByLabel("Nome").fill(NOME);
    await page.getByLabel("E-mail").fill(`${randomBytes(6).toString("hex")}@exemplo.invalid`);
    await page.getByLabel("Senha").fill(`cavalo-${randomBytes(6).toString("hex")}`);
    await page.getByLabel("Fuso horário").selectOption("America/Sao_Paulo");
    await page.evaluate(() => document.fonts.ready);
    await page.getByRole("checkbox", { name: /li e aceito/i }).check();
    await page.getByRole("button", { name: "Criar conta" }).click();
    await page.getByLabel("Título da tarefa").fill("Organizar os próximos passos");
    await expect(page.locator(".painel-cabecalho h1")).toContainText("Pessoa");
    const primeiro = page.waitForRequest(
      (pedido) => pedido.url().endsWith("/api/v1/comandos") && pedido.method() === "POST",
    );
    await page.getByRole("button", { name: "Salvar no painel" }).click();
    const pedido = await primeiro;
    const conta = pedido.headers()["x-app-account"];
    if (!conta) throw new Error("Conta da tela ausente.");
    const operacao = pedido.postDataJSON();
    await expect(page.getByRole("heading", { name: /Pessoa/ })).toBeVisible();
    for (let i = 0; i < 11; i++) {
      const resposta = await page.request.post("/api/v1/comandos", {
        headers: { "x-app-account": conta, origin: new URL(page.url()).origin },
        data: {
          ...operacao,
          operation_id: randomUUID(),
          entity_id: randomUUID(),
          changes: { ...operacao.changes, title: { next: `Tarefa sintética ${i + 2}` } },
        },
      });
      expect((await resposta.json()).receipt.result).toBe("applied");
    }
    await page.reload();
    await expect(page.locator(".menu-contador")).toHaveText("12");
    const cabecalho = page.locator(".painel-cabecalho");
    await page.evaluate(() => document.fonts.ready);
    // O relógio do cliente é corrigido pela hora do serviço; a porta sintética fixa os dois.
    let horaDoServico = new Date("2027-05-01T12:00:00Z").toUTCString();
    await page.route("**/api/v1/consultas/**", async (rota) => {
      const resposta = await rota.fetch();
      await rota.fulfill({
        response: resposta,
        headers: { ...resposta.headers(), date: horaDoServico },
      });
    });
    for (const [hora, saudacao] of [
      ["2027-05-01T12:00:00Z", "Bom dia, Pessoa."],
      ["2027-05-01T18:00:00Z", "Boa tarde, Pessoa."],
      ["2027-05-01T23:00:00Z", "Boa noite, Pessoa."],
    ] as const) {
      horaDoServico = new Date(hora).toUTCString();
      await page.clock.setFixedTime(new Date(hora));
      await page.getByRole("link", { name: /^Tarefas/ }).click();
      await expect(page.getByRole("heading", { name: "Tarefas", exact: true })).toBeVisible();
      await page.waitForLoadState("networkidle");
      await page.getByRole("link", { name: "Painel", exact: true }).click();
      await expect(cabecalho.locator("h1")).toHaveText(saudacao);
      await page.waitForLoadState("networkidle");
      for (const largura of [1280, 1440]) {
        await page.setViewportSize({ width: largura, height: 900 });
        expect(
          await cabecalho.locator("h1").evaluate((el) => getComputedStyle(el, "::before").width),
        ).toBe("0px");
        expect(
          await cabecalho.locator("p").evaluate((el) => getComputedStyle(el, "::before").width),
        ).toBe("0px");
        const atual = await cabecalho.screenshot();
        // Referência de 04f2ddc, anterior à proteção por linha; a data curta não a aciona.
        const anterior = await injetarEstilo(
          page,
          `.painel-cabecalho h1 { width: auto; max-width: none; overflow: visible; text-overflow: clip; white-space: normal; } .painel-cabecalho p { width: auto; max-width: none; } .painel-cabecalho h1, .painel-cabecalho p { z-index: 2; } .painel-cabecalho h1::before, .painel-cabecalho p::before { content: none; } .painel-cabecalho h1 span, .painel-cabecalho p span { display: contents; }`,
        );
        const referencia = await cabecalho.screenshot();
        await anterior();
        await conferirPixelsDaCaptura(
          page,
          atual,
          referencia,
          `${saudacao} em ${largura}`,
          DELTA_DO_PERCURSO,
        );
        if (tema === "dark" && saudacao === "Bom dia, Pessoa." && largura === 1280) {
          const mutacao = await injetarEstilo(
            page,
            ".painel-cabecalho h1 span { color: #ff00ff !important; transition: none !important; }",
          );
          try {
            await expect(cabecalho.locator("h1 span")).toHaveCSS("color", "rgb(255, 0, 255)");
            const alterada = await cabecalho.screenshot();
            await expect(
              conferirPixelsDaCaptura(
                page,
                alterada,
                atual,
                "Cor do título alterada",
                DELTA_DO_PERCURSO,
              ),
            ).rejects.toThrow(/Cor do título alterada.*"maiorDelta":[1-9]\d/);
          } finally {
            await mutacao();
          }
        }
      }
    }
    await capturarParaAprovacao(page, {
      ticket: "MC03-01",
      titulo: "Painel",
      tela: "painel",
      estado: "percurso",
      tema: tema === "dark" ? "grafite" : "claro",
      largura: page.viewportSize()?.width ?? 1440,
    });
  });
}

const PRIMEIRO_NOME = "Maximilianosupercomprido";
for (const tema of ["light", "dark"] as const) {
  test(`saudação comprida tem contraste e cabe no Painel em ${tema}`, async ({ page }) => {
    expect(PRIMEIRO_NOME).toHaveLength(24);
    await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
    await page.goto("/criar-conta");
    await page.getByLabel("Nome").fill(`${PRIMEIRO_NOME} Sintético`);
    await page.getByLabel("E-mail").fill(`${randomBytes(6).toString("hex")}@exemplo.invalid`);
    await page.getByLabel("Senha").fill(`cavalo-${randomBytes(6).toString("hex")}`);
    await page.getByRole("checkbox", { name: /li e aceito/i }).check();
    await page.getByRole("button", { name: "Criar conta" }).click();
    await page.getByRole("button", { name: "Fazer depois" }).click();
    const titulo = page.locator(".painel-cabecalho h1");
    await expect(page.locator(".tarefas-de-hoje")).toBeVisible();
    await expect(titulo).toContainText(PRIMEIRO_NOME);
    await expect(titulo).toHaveAccessibleName(new RegExp(PRIMEIRO_NOME));
    await page.evaluate(() => document.fonts.ready);
    await page
      .locator(".painel-cabecalho img")
      .evaluate((imagem) => (imagem as HTMLImageElement).decode());
    for (const largura of [1440, 1000, 720, 390, 320]) {
      await page.setViewportSize({ width: largura, height: 900 });
      const medidas = await titulo.evaluate((el) => {
        const faixa = document.createRange();
        faixa.selectNodeContents(el);
        const texto = faixa.getBoundingClientRect();
        const caixa = el.getBoundingClientRect();
        const estilo = getComputedStyle(el);
        const conteudo = el.querySelector("span") ?? el;
        const estiloConteudo = getComputedStyle(conteudo);
        const direita = Math.min(caixa.right, texto.right, innerWidth);
        return {
          x: Math.max(caixa.left, texto.left, 0),
          y: texto.top,
          width: direita - Math.max(caixa.left, texto.left, 0),
          height: texto.height,
          cor: estilo.color,
          linha: estilo.lineHeight,
          altura: caixa.height,
          truncado: conteudo.scrollWidth > conteudo.clientWidth,
          overflow: estiloConteudo.textOverflow,
          nowrap: estiloConteudo.whiteSpace,
          scroll: document.documentElement.scrollWidth,
          bloco:
            (document.querySelector(".tarefas-de-hoje")?.getBoundingClientRect().top ?? 0) +
            window.scrollY,
        };
      });
      expect(medidas.altura).toBeCloseTo(Number.parseFloat(medidas.linha), 0);
      expect(medidas.scroll).toBeLessThanOrEqual(largura);
      if (medidas.truncado) {
        expect(medidas.overflow).toBe("ellipsis");
        expect(medidas.nowrap).toBe("nowrap");
        const comProtecao = await titulo.screenshot();
        const semProtecao = await injetarEstilo(
          page,
          ".painel-cabecalho h1 span { padding-inline-end: 0; margin-inline-end: 0; }",
        );
        const anterior = await titulo.screenshot();
        await semProtecao();
        expect(comProtecao.equals(anterior), `Reticência mudou em ${largura}`).toBe(true);
      }
      // Fotografar um elemento pode rolar a janela; compare a posição no documento.
      const blocoComNomeCurto = await titulo.evaluate((el) => {
        const conteudo = el.querySelector("span") ?? el;
        const texto = conteudo.textContent;
        conteudo.textContent = "Olá, Lia.";
        const topo =
          (document.querySelector(".tarefas-de-hoje")?.getBoundingClientRect().top ?? 0) +
          window.scrollY;
        conteudo.textContent = texto;
        return topo;
      });
      expect(medidas.bloco).toBe(blocoComNomeCurto);
      const nevoa = await titulo.evaluate((el) => ({
        largura: Number.parseFloat(getComputedStyle(el, "::before").width),
        inicio: getComputedStyle(el, "::before").left,
      }));
      if (largura === 1440) {
        expect(nevoa.inicio).toBe("730px");
        const caixaCabecalho = await page.locator(".painel-cabecalho").boundingBox();
        const caixaTitulo = await titulo.boundingBox();
        if (!caixaCabecalho || !caixaTitulo) throw new Error("Cabeçalho ausente.");
        const x = Math.ceil(caixaTitulo.x + caixaTitulo.width + 40);
        const clip = { x, y: caixaCabecalho.y, width: largura - x, height: caixaCabecalho.height };
        const fotoComNomeLongo = await page.screenshot({ clip, animations: "disabled" });
        const estado = await titulo.evaluate((el) => {
          const conteudo = el.querySelector("span") ?? el;
          const texto = conteudo.textContent;
          const cabecalho = el.closest("header");
          const classe = cabecalho?.className ?? "";
          conteudo.textContent = "Bom dia, Pessoa.";
          cabecalho?.classList.remove("painel-cabecalho--nome-longo");
          return { texto, classe };
        });
        const fotoComNomeCurto = await page.screenshot({ clip, animations: "disabled" });
        await titulo.evaluate((el, anterior) => {
          const conteudo = el.querySelector("span") ?? el;
          conteudo.textContent = anterior.texto;
          const cabecalho = el.closest("header");
          if (cabecalho) cabecalho.className = anterior.classe;
        }, estado);
        await conferirPixelsDaCaptura(
          page,
          fotoComNomeLongo,
          fotoComNomeCurto,
          "Foto à direita da saudação deve permanecer igual",
          0,
        );
        const imagemOculta = await injetarEstilo(
          page,
          ".painel-foto { visibility: hidden !important; }",
        );
        try {
          const semFoto = await page.screenshot({ clip, animations: "disabled" });
          await expect(
            conferirPixelsDaCaptura(page, semFoto, fotoComNomeLongo, "Foto removida", 0),
          ).rejects.toThrow(/Foto removida/);
        } finally {
          await imagemOculta();
        }
      }
      await capturarParaAprovacao(page, {
        ticket: "MC03-01",
        titulo: "Saudação no Painel",
        tela: "saudacao",
        estado: "nome-longo",
        tema: tema === "dark" ? "grafite" : "claro",
        largura,
      });
      await titulo.evaluate((el) => {
        el.style.color = "transparent";
      });
      const imagem = (await page.screenshot()).toString("base64");
      await titulo.evaluate((el) => {
        el.style.removeProperty("color");
      });
      const contraste = await page.evaluate(
        async ({ dados, regiao }) => {
          const imagem = new Image();
          imagem.src = `data:image/png;base64,${dados}`;
          await imagem.decode();
          const canvas = document.createElement("canvas");
          canvas.width = imagem.width;
          canvas.height = imagem.height;
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          if (!ctx) throw new Error("Canvas indisponível.");
          ctx.drawImage(imagem, 0, 0);
          const escala = imagem.width / innerWidth;
          const lum = (canais: number[]) =>
            canais.reduce((soma, canal, i) => {
              const x = canal / 255;
              return (
                soma +
                (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4) *
                  ([0.2126, 0.7152, 0.0722][i] ?? 0)
              );
            }, 0);
          const frente = lum((regiao.cor.match(/\d+/g) ?? []).slice(0, 3).map(Number));
          const pixels = ctx.getImageData(
            Math.floor(regiao.x * escala),
            Math.floor(regiao.y * escala),
            Math.ceil(regiao.width * escala),
            Math.ceil(regiao.height * escala),
          ).data;
          let minimo = Infinity;
          for (let i = 0; i < pixels.length; i += 4) {
            const fundo = lum([pixels[i] ?? 0, pixels[i + 1] ?? 0, pixels[i + 2] ?? 0]);
            minimo = Math.min(
              minimo,
              (Math.max(frente, fundo) + 0.05) / (Math.min(frente, fundo) + 0.05),
            );
          }
          return minimo;
        },
        { dados: imagem, regiao: medidas },
      );
      expect(contraste, `Contraste mínimo em ${largura} ${tema}`).toBeGreaterThanOrEqual(4.5);
    }
  });
}
