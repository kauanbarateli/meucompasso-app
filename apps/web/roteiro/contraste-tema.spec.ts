import { auditarPagina } from "../e2e/auditoria.ts";
import { expect, test } from "./casca.ts";

test("a troca de tema preserva contraste dos botões em todos os quadros", async ({ page, app }) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
  await app.abrir();
  // Os dois botões medidos só aparecem depois da primeira leitura das tarefas.
  await expect(page.locator(".tarefas-vazio button").first()).toBeVisible();
  await expect(page.locator(".bloco-acao button svg").first()).toBeVisible();
  const amostras = await page.evaluate(async () => {
    const texto = document.querySelector<HTMLButtonElement>(".tarefas-vazio button");
    const mais = document.querySelector<SVGElement>(".bloco-acao button svg");
    if (!texto || !mais?.parentElement) throw new Error("Botões de prova ausentes.");
    const razao = (primeira: string, segunda: string) => {
      const canais = (cor: string) => (cor.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
      const luminancia = (cor: string) =>
        canais(cor).reduce((soma, canal, indice) => {
          const normal = canal / 255;
          return (
            soma +
            (normal <= 0.04045 ? normal / 12.92 : ((normal + 0.055) / 1.055) ** 2.4) *
              ([0.2126, 0.7152, 0.0722][indice] ?? 0)
          );
        }, 0);
      const [maior = 0, menor = 0] = [luminancia(primeira), luminancia(segunda)].sort(
        (a, b) => b - a,
      );
      return (maior + 0.05) / (menor + 0.05);
    };
    getComputedStyle(texto).backgroundColor;
    document.documentElement.setAttribute("data-mc-theme", "grafite");
    const valores: { texto: number; icone: number; fundo: string; cor: string }[] = [];
    for (let quadro = 0; quadro < 15; quadro++) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const estilo = getComputedStyle(texto);
      const estiloMais = getComputedStyle(mais);
      const fundoMais = getComputedStyle(mais.parentElement).backgroundColor;
      valores.push({
        texto: razao(estilo.color, estilo.backgroundColor),
        icone: razao(estiloMais.color, fundoMais),
        fundo: estilo.backgroundColor,
        cor: estilo.color,
      });
    }
    return valores;
  });
  expect(
    Math.min(...amostras.map((quadro) => quadro.texto)),
    JSON.stringify(amostras),
  ).toBeGreaterThanOrEqual(4.5);
  expect(
    Math.min(...amostras.map((quadro) => quadro.icone)),
    JSON.stringify(amostras),
  ).toBeGreaterThanOrEqual(3);
});

test("auditoria acusa texto e ícone com as cores ruins da captura", async ({ page, app }) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await app.abrir();
  // Os dois botões só aparecem depois da primeira leitura das tarefas.
  await expect(page.locator(".tarefas-vazio button").first()).toBeVisible();
  await expect(page.locator(".bloco-acao button svg").first()).toBeVisible();
  await page.evaluate(() => {
    const texto = document.querySelector<HTMLButtonElement>(".tarefas-vazio button");
    const mais = document.querySelector<SVGElement>(".bloco-acao button svg");
    if (!texto || !mais?.parentElement) throw new Error("Botões de prova ausentes.");
    texto.id = "contraste-texto";
    texto.style.setProperty("background-color", "#f1f3f5", "important");
    texto.style.setProperty("color", "#d3d6de", "important");
    mais.id = "contraste-icone";
    mais.parentElement.style.setProperty("background-color", "#f1f3f5", "important");
    mais.parentElement.style.setProperty("color", "#d3d6de", "important");
  });
  const achados = await auditarPagina(page, "main");
  expect(achados).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ tipo: "texto", elemento: "button#contraste-texto" }),
      expect.objectContaining({ tipo: "ícone", elemento: "svg#contraste-icone" }),
    ]),
  );
});
