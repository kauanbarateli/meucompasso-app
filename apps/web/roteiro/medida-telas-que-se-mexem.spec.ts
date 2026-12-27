/** Medição temporária dos elementos anteriores aos controles que se deslocam na abertura. */
import { expect, test } from "./casca.ts";

for (const { nome, endereco, seletor } of [
  { nome: "Agenda", endereco: "/agenda", seletor: "main button" },
  { nome: "Ajustes", endereco: "/ajustes", seletor: "main button" },
  { nome: "Drive no Painel", endereco: "/", seletor: '.bloco-registrado a[href="/drive"]' },
]) {
  for (const largura of [320, 375, 1440]) {
    test(`mede ${nome} por dentro · ${largura}`, async ({ page, app, casca }) => {
      test.skip(casca !== "next", "A medição observa a primeira pintura entregue pelo serviço.");
      await page.setViewportSize({ width: largura, height: 900 });
      await app.abrir();
      if (endereco !== "/") await page.goto(endereco);
      await page.addInitScript((seletor) => {
        type Retangulo = { x: number; y: number; altura: number };
        type Mudanca = { elemento: string; antes?: Retangulo; depois?: Retangulo };
        type Quadro = { instante: number; botao: Retangulo; mudou: Mudanca[] };
        const pagina = window as Window & {
          __medidaDasTelas?: { terminou: boolean; inicio?: Retangulo; quadros: Quadro[] };
        };
        const registro: NonNullable<typeof pagina.__medidaDasTelas> = {
          terminou: false,
          quadros: [],
        };
        pagina.__medidaDasTelas = registro;
        const anteriores = new Map<Element, Retangulo>();
        let comeco: number | undefined;
        const forma = (elemento: Element) => {
          const caixa = elemento.getBoundingClientRect();
          return {
            x: Math.round(caixa.x * 10) / 10,
            y: Math.round(caixa.y * 10) / 10,
            altura: Math.round(caixa.height * 10) / 10,
          };
        };
        const nomear = (elemento: Element) =>
          `${elemento.tagName}.${elemento.className} ${elemento.textContent?.trim().slice(0, 70) ?? ""}`;
        const medir = (instante: number) => {
          const conteudo = document.querySelector("[data-com-conta]");
          const alvo = document.querySelector(seletor);
          if (
            !conteudo ||
            conteudo.hasAttribute("data-sessao-por-conferir") ||
            conteudo.hasAttribute("inert") ||
            !alvo ||
            !alvo.getClientRects().length
          ) {
            requestAnimationFrame(medir);
            return;
          }
          comeco ??= instante;
          const botao = forma(alvo);
          registro.inicio ??= botao;
          const mudou: Mudanca[] = [];
          for (const elemento of document.querySelectorAll(
            "main, header, section, aside, div, p, h1, h2, h3, button, a",
          )) {
            const depois = forma(elemento);
            if (depois.y > botao.y + botao.altura || !depois.altura) continue;
            const antes = anteriores.get(elemento);
            if (
              !antes ||
              antes.x !== depois.x ||
              antes.y !== depois.y ||
              antes.altura !== depois.altura
            )
              mudou.push({ elemento: nomear(elemento), ...(antes && { antes }), depois });
            anteriores.set(elemento, depois);
          }
          for (const [elemento, antes] of anteriores) {
            if (!elemento.isConnected) {
              mudou.push({ elemento: nomear(elemento), antes });
              anteriores.delete(elemento);
            }
          }
          if (mudou.length)
            registro.quadros.push({ instante: Math.round(instante - comeco), botao, mudou });
          if (instante - comeco >= 1_500) registro.terminou = true;
          else requestAnimationFrame(medir);
        };
        requestAnimationFrame(medir);
      }, seletor);
      let soltarCodigo = () => {};
      let soltarConsultas = () => {};
      const codigo = new Promise<void>((resolver) => {
        soltarCodigo = resolver;
      });
      const consultas = new Promise<void>((resolver) => {
        soltarConsultas = resolver;
      });
      let drivePedidos = 0;
      await page.route("**/_next/static/**/*.js", async (rota) => {
        await codigo;
        await rota.continue().catch(() => {});
      });
      await page.route(
        (url) => {
          const nome = url.pathname.split("/").at(-1);
          return (
            url.pathname.startsWith("/api/v1/consultas/") &&
            [
              "perfisDoPainel",
              "minhaConta",
              "centralDeAvisos",
              "tarefasDoSeuDia",
              "drive",
            ].includes(nome ?? "")
          );
        },
        async (rota) => {
          if (new URL(rota.request().url()).pathname.endsWith("/drive")) drivePedidos += 1;
          await consultas;
          await rota.continue().catch(() => {});
        },
      );
      try {
        await page.reload({ waitUntil: "commit" });
        await expect(page.locator(seletor).first()).toBeVisible();
        soltarCodigo();
        if (nome === "Drive no Painel") await expect.poll(() => drivePedidos).toBeGreaterThan(0);
        soltarConsultas();
        await expect
          .poll(() =>
            page.evaluate(
              () =>
                (window as Window & { __medidaDasTelas?: { terminou: boolean } }).__medidaDasTelas
                  ?.terminou,
            ),
          )
          .toBe(true);
        const registro = await page.evaluate(
          () =>
            (
              window as Window & {
                __medidaDasTelas?: {
                  inicio?: { x: number; y: number };
                  quadros: { botao: { x: number; y: number } }[];
                };
              }
            ).__medidaDasTelas,
        );
        if (!registro?.inicio) throw new Error("Faltou a posição inicial.");
        const inicio = registro.inicio;
        const distancia = Math.max(
          ...registro.quadros.map(({ botao }) =>
            Math.max(Math.abs(botao.x - inicio.x), Math.abs(botao.y - inicio.y)),
          ),
        );
        expect(distancia, `Medida por dentro: ${JSON.stringify(registro)}`).toBeLessThanOrEqual(1);
      } finally {
        soltarCodigo();
        soltarConsultas();
        await page.unrouteAll({ behavior: "wait" });
      }
    });
  }
}
