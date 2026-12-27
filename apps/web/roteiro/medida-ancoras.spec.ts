/** Medição temporária dos elementos que antecedem cada controle em sua coluna. */
import { expect, test } from "./casca.ts";

for (const { nome, endereco, seletor } of [
  { nome: "Ajustes", endereco: "/ajustes", seletor: "main button" },
  { nome: "Drive no Painel", endereco: "/", seletor: '.bloco-registrado a[href="/drive"]' },
]) {
  for (const largura of [320, 375, 1440]) {
    test(`mede âncoras de ${nome} · ${largura}`, async ({ page, app, casca }) => {
      test.skip(casca !== "next", "A medição parte do HTML do serviço.");
      await page.setViewportSize({ width: largura, height: 900 });
      await app.abrir();
      if (endereco !== "/") await page.goto(endereco);
      await page.addInitScript((seletor) => {
        type Posicao = { x: number; y: number; altura: number; largura: number };
        type Mudanca = { nome: string; antes?: Posicao; depois?: Posicao };
        const pagina = window as Window & {
          __ancoras?: {
            terminou: boolean;
            inicio?: Posicao;
            quadros: { tempo: number; alvo: Posicao; mudou: Mudanca[]; fontes: string }[];
          };
        };
        const registro: NonNullable<typeof pagina.__ancoras> = { terminou: false, quadros: [] };
        pagina.__ancoras = registro;
        const anteriores = new Map<Element, Posicao>();
        let comeco: number | undefined;
        let alvoAnterior: Posicao | undefined;
        const medida = (elemento: Element): Posicao => {
          const caixa = elemento.getBoundingClientRect();
          return {
            x: Math.round(caixa.x * 10) / 10,
            y: Math.round(caixa.y * 10) / 10,
            altura: Math.round(caixa.height * 10) / 10,
            largura: Math.round(caixa.width * 10) / 10,
          };
        };
        const medir = (tempo: number) => {
          const conteudo = document.querySelector("[data-com-conta]");
          const controle = document.querySelector(seletor);
          if (
            !conteudo ||
            conteudo.hasAttribute("data-sessao-por-conferir") ||
            conteudo.hasAttribute("inert") ||
            !controle ||
            !controle.getClientRects().length
          ) {
            requestAnimationFrame(medir);
            return;
          }
          const alvo = medida(controle);
          registro.inicio ??= alvo;
          comeco ??= tempo;
          const mudou: Mudanca[] = [];
          for (const elemento of document.querySelectorAll(
            ".painel-cabecalho, .conta-email-pendente, .painel-coluna > div, .ajustes-cabecalho, .ajustes-acoes, .acao-do-cabecalho, .perfis-controles, .perfis-personalizar",
          )) {
            const depois = medida(elemento);
            if (!depois.altura || depois.y > alvo.y + alvo.altura) continue;
            const antes = anteriores.get(elemento);
            if (
              !antes ||
              antes.x !== depois.x ||
              antes.y !== depois.y ||
              antes.altura !== depois.altura ||
              antes.largura !== depois.largura
            ) {
              const bloco = elemento.querySelector(".bloco h3")?.textContent?.trim();
              mudou.push({
                nome: `${elemento.tagName}.${elemento.className}${bloco ? ` (${bloco})` : ""}`,
                ...(antes && { antes }),
                depois,
              });
            }
            anteriores.set(elemento, depois);
          }
          for (const [elemento, antes] of anteriores) {
            if (!elemento.isConnected) {
              mudou.push({ nome: `${elemento.tagName}.${elemento.className}`, antes });
              anteriores.delete(elemento);
            }
          }
          if (
            mudou.length ||
            !alvoAnterior ||
            alvo.x !== alvoAnterior.x ||
            alvo.y !== alvoAnterior.y
          )
            registro.quadros.push({
              tempo: Math.round(tempo - comeco),
              alvo,
              mudou,
              fontes: document.fonts.status,
            });
          alvoAnterior = alvo;
          if (tempo - comeco >= 1_500) registro.terminou = true;
          else requestAnimationFrame(medir);
        };
        requestAnimationFrame(medir);
      }, seletor);
      let soltarCodigo = () => {};
      let soltarConsultas = () => {};
      let esperados = 0;
      const codigo = new Promise<void>((resolver) => {
        soltarCodigo = resolver;
      });
      const consultas = new Promise<void>((resolver) => {
        soltarConsultas = resolver;
      });
      await page.route("**/_next/static/**/*.js", async (rota) => {
        await codigo;
        await rota.continue().catch(() => {});
      });
      await page.route(
        (url) => {
          const chave = url.pathname.split("/").at(-1);
          return (
            url.pathname.startsWith("/api/v1/consultas/") &&
            [
              "perfisDoPainel",
              "minhaConta",
              "centralDeAvisos",
              "tarefasDoSeuDia",
              "drive",
            ].includes(chave ?? "")
          );
        },
        async (rota) => {
          const nomeDaConsulta = new URL(rota.request().url()).pathname.split("/").at(-1);
          if (nomeDaConsulta === (nome === "Ajustes" ? "perfisDoPainel" : "drive")) esperados += 1;
          await consultas;
          await rota.continue().catch(() => {});
        },
      );
      try {
        await page.reload({ waitUntil: "commit" });
        await expect(page.locator(seletor).first()).toBeVisible();
        soltarCodigo();
        await expect.poll(() => esperados).toBeGreaterThan(0);
        soltarConsultas();
        await expect
          .poll(() =>
            page.evaluate(
              () => (window as Window & { __ancoras?: { terminou: boolean } }).__ancoras?.terminou,
            ),
          )
          .toBe(true);
        const registro = await page.evaluate(
          () =>
            (
              window as Window & {
                __ancoras?: {
                  inicio?: { x: number; y: number };
                  quadros: { alvo: { x: number; y: number } }[];
                };
              }
            ).__ancoras,
        );
        if (!registro?.inicio) throw new Error("Falta o primeiro quadro.");
        const inicio = registro.inicio;
        const distancia = Math.max(
          ...registro.quadros.map(({ alvo }) =>
            Math.max(Math.abs(alvo.x - inicio.x), Math.abs(alvo.y - inicio.y)),
          ),
        );
        expect(distancia, `Âncoras: ${JSON.stringify(registro)}`).toBeLessThanOrEqual(1);
      } finally {
        soltarCodigo();
        soltarConsultas();
        await page.unrouteAll({ behavior: "wait" });
      }
    });
  }
}
