/** Medição temporária da primeira pintura, para localizar o deslocamento anterior ao toque. */
import { expect, test } from "./casca.ts";

test("mede quadro a quadro o primeiro botão de Tarefas", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A primeira pintura vem do serviço web.");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 320, height: 900 });
  await page.addInitScript(() => {
    type Medida = { nome: string; topo: number; altura: number };
    type Mudanca = { instante: number; x: number; y: number; mudou: Medida[] };
    const pagina = window as Window & {
      __medidaDoPainel?: {
        terminou: boolean;
        inicio?: { x: number; y: number };
        mudancas: Mudanca[];
      };
    };
    const registro: NonNullable<typeof pagina.__medidaDoPainel> = { terminou: false, mudancas: [] };
    pagina.__medidaDoPainel = registro;
    const anteriores = new WeakMap<Element, { topo: number; altura: number }>();
    let comecou: number | undefined;
    let ultimoX: number | undefined;
    let ultimoY: number | undefined;
    const medir = (instante: number) => {
      const conteudo = document.querySelector("[data-com-conta]");
      const botao = document.querySelector(".tarefas-de-hoje .bloco-acao button");
      if (
        !conteudo ||
        conteudo.hasAttribute("data-sessao-por-conferir") ||
        conteudo.hasAttribute("inert") ||
        !botao ||
        !botao.getClientRects().length
      ) {
        requestAnimationFrame(medir);
        return;
      }
      const caixa = botao.getBoundingClientRect();
      comecou ??= instante;
      registro.inicio ??= { x: caixa.x, y: caixa.y };
      const candidatos = document.querySelectorAll(
        ".painel-cabecalho, .painel, .painel-blocos, .painel-coluna, .bloco-registrado, .bloco-cabecalho, .tarefas-de-hoje, [data-com-conta] aside, [data-com-conta] section",
      );
      const mudou: Medida[] = [];
      for (const elemento of candidatos) {
        const retangulo = elemento.getBoundingClientRect();
        if (retangulo.top > caixa.bottom || !retangulo.height) continue;
        const antes = anteriores.get(elemento);
        if (
          !antes ||
          Math.abs(antes.topo - retangulo.top) > 0.25 ||
          Math.abs(antes.altura - retangulo.height) > 0.25
        ) {
          mudou.push({
            nome: `${elemento.tagName}.${elemento.className}`,
            topo: retangulo.top,
            altura: retangulo.height,
          });
        }
        anteriores.set(elemento, { topo: retangulo.top, altura: retangulo.height });
      }
      if (
        ultimoX === undefined ||
        Math.abs(caixa.x - ultimoX) > 0.25 ||
        Math.abs(caixa.y - (ultimoY ?? caixa.y)) > 0.25
      ) {
        registro.mudancas.push({
          instante: Math.round(instante - comecou),
          x: caixa.x,
          y: caixa.y,
          mudou,
        });
        ultimoX = caixa.x;
        ultimoY = caixa.y;
      }
      if (instante - comecou >= 1_500) registro.terminou = true;
      else requestAnimationFrame(medir);
    };
    requestAnimationFrame(medir);
  });
  await app.abrir();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as Window & { __medidaDoPainel?: { terminou: boolean } }).__medidaDoPainel
            ?.terminou,
      ),
    )
    .toBe(true);
  const registro = await page.evaluate(
    () =>
      (
        window as Window & {
          __medidaDoPainel?: {
            inicio: { x: number; y: number };
            mudancas: { x: number; y: number }[];
          };
        }
      ).__medidaDoPainel,
  );
  if (!registro?.inicio) throw new Error("Faltou a primeira medida do botão.");
  const deslocamento = Math.max(
    ...registro.mudancas.map(({ x, y }) =>
      Math.max(Math.abs(x - registro.inicio.x), Math.abs(y - registro.inicio.y)),
    ),
  );
  expect(deslocamento, `Medidas do Painel: ${JSON.stringify(registro)}`).toBeLessThanOrEqual(1);
});
