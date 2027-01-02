// capturas: mc30-01ms96cmenu2 --project=memoria --project=safari --data-de-hoje
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { build } from "vite";
import { assinaturaDoProduto } from "../../mac/vite.assinatura.ts";

// A página de teste é montada à parte, sem mudar o pacote em uso nem ligar outro servidor.
const arquivos = new Map<string, string | Buffer>();
const origem = "https://tarefas.invalid";
const titulo = "Revisar o roteiro da oficina";
const botao = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
const dialogo = (p: Page) => p.getByRole("dialog");
const fora: string[] = [];
test.beforeAll(async () => {
  const resultado = await build({
    configFile: false,
    plugins: [assinaturaDoProduto()],
    envDir: false,
    publicDir: false,
    logLevel: "error",
    // Em modo biblioteca o Vite deixa a escolha de versão do React para quem o usa.
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      write: false,
      lib: {
        entry: fileURLToPath(new URL("../../mac/roteiro/tarefas-locais-cenario.tsx", import.meta.url)),
        formats: ["es"],
        fileName: () => "local.js",
        cssFileName: "local",
      },
    },
  });
  for (const pacote of Array.isArray(resultado) ? resultado : [resultado]) {
    if (!("output" in pacote)) continue;
    for (const parte of pacote.output) {
      arquivos.set(
        `/${parte.fileName}`,
        parte.type === "chunk" ? parte.code : Buffer.from(parte.source),
      );
    }
  }
  expect([...arquivos.keys()]).toEqual(expect.arrayContaining(["/local.css", "/local.js"]));
});

test.beforeEach(async ({ page }) => {
  fora.length = 0;
  page.on("pageerror", (e) => fora.push(e.message));
  await page.clock.setFixedTime(new Date("2027-01-05T14:00:00Z"));
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    const body = arquivos.get(url.pathname);
    if (url.origin === origem && body)
      return route.fulfill({
        body,
        contentType: url.pathname.endsWith(".svg")
          ? "image/svg+xml"
          : url.pathname.endsWith(".css")
            ? "text/css"
            : "application/javascript",
      });
    if (url.origin === origem && route.request().resourceType() === "document") {
      const tema = url.searchParams.get("tema") === "grafite" ? "grafite" : "claro";
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html lang="pt-BR" data-mc-theme="${tema}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/local.css"><body><div id="local"></div><script type="module" src="/local.js"></script></body></html>`,
      });
    }
    fora.push(route.request().resourceType());
    return route.abort();
  });
});
test.afterEach(async ({ page }) => {
  expect(fora).toEqual([]);
  expect(await page.evaluate(() => sessionStorage.getItem("tarefas.envio"))).toBeNull();
});

async function abrir(page: Page, estado = "lista", tema = "claro") {
  await page.emulateMedia({
    colorScheme: tema === "grafite" ? "dark" : "light",
    reducedMotion: "reduce",
  });
  await page.goto(`${origem}/${estado}?tema=${tema}`);
  expect(fora).toEqual([]);
  await expect(page.locator("h1")).toBeVisible();
  await page.context().setOffline(true);
}
async function foto(page: Page, tema: string, nome: string) {
  await expect(page.locator("body")).not.toContainText(
    /ClickUp|delegação|entrar|conta|fila|em conflito|outro aparelho|enviando|envio|conexão|pessoal/i,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (process.env.CAPTURAS)
    await page.screenshot({
      path: `../../test-results/fidelidade/MS82/${test.info().project.name}-${tema}-${nome}.png`,
      animations: "disabled",
    });
}
for (const tema of ["claro", "grafite"]) {
  test(`${tema} · menu, lista, detalhe, quadro e movimento por teclado`, async ({ page }) => {
    await abrir(page, "lista", tema);
    await expect(page.locator("aside a")).toHaveText([
      "Painel",
      "Tarefas",
      "Notas",
      "Projetos",
      "Agenda",
      "Hábitos",
      "Estudos",
      "Biblioteca",
      "Finanças",
      "Ajustes",
    ]);
    await expect(botao(page, titulo)).toBeVisible();
    await foto(page, tema, "lista");
    await page.getByRole("link", { name: "Tarefas" }).click();
    await expect(page.locator("h1")).toBeFocused();
    await botao(page, titulo).click();
    await expect(dialogo(page).getByLabel("Título", { exact: true })).toHaveValue(titulo);
    await foto(page, tema, "detalhe");
    await page.keyboard.press("Escape");
    await expect(dialogo(page)).toBeHidden();
    await botao(page, "Quadro").click();
    const alca = botao(page, `Mover ${titulo}`);
    await expect(alca).toBeVisible();
    await foto(page, tema, "quadro");
    await alca.focus();
    for (const tecla of ["Space", "ArrowRight", "Space"]) await page.keyboard.press(tecla);
    await expect(
      page
        .getByRole("region", { name: "Em andamento", exact: true })
        .getByText(titulo, { exact: true }),
    ).toBeVisible();
    await botao(page, "Lista").click();
    await expect(page.locator(".tarefas-linha").filter({ hasText: titulo })).toHaveAttribute(
      "data-situacao",
      "in_progress",
    );
  });
  test(`${tema} · erro ao criar, repetir, concluir, reabrir, excluir e restaurar`, async ({
    page,
  }) => {
    await abrir(page, "erro", tema);
    const texto = "Fazer o mapa da trilha";
    await botao(page, "Nova tarefa").click();
    const campo = dialogo(page).getByRole("textbox");
    await campo.fill(texto);
    await botao(page, "Salvar tarefa").click();
    await expect(campo).toHaveValue(texto);
    await expect(dialogo(page).getByRole("alert")).toContainText("Não foi salvo");
    await foto(page, tema, "erro-criar");
    await botao(page, "Tentar de novo").click();
    await botao(page, "Voltar às tarefas").click();
    await expect(botao(page, texto)).toHaveCount(1);
    const caixa = (acao: string) =>
      page.getByRole("checkbox", { name: `${acao} ${texto}`, exact: true });
    await caixa("Concluir").press("Space");
    await expect(caixa("Reabrir")).toBeChecked();
    await caixa("Reabrir").press("Space");
    await expect(caixa("Concluir")).not.toBeChecked();
    await botao(page, texto).click();
    await botao(page, "Excluir tarefa").click();
    await botao(page, "Confirmar exclusão").click();
    await expect(dialogo(page)).toBeHidden();
    // Guarda também os nomes que aparecem por um instante antes da resposta.
    const observar = await page.evaluateHandle(() => {
      const vistas = new Set<string>();
      const observer = new MutationObserver(() => {
        for (const item of document.querySelectorAll(".tarefas-excluida"))
          vistas.add(item.textContent ?? "");
      });
      observer.observe(document.body, { childList: true, subtree: true });
      return () => {
        observer.disconnect();
        return [...vistas];
      };
    });
    await page.locator("#filtro-situacao").selectOption("deleted");
    await expect(page.locator(".tarefas-excluida")).toHaveText([texto]);
    expect(await observar.evaluate((nomes) => nomes())).toEqual([texto]);
    await observar.dispose();
    await foto(page, tema, "excluidas");
    await botao(page, "Restaurar").click();
    await expect(botao(page, "Restaurar")).toHaveCount(0);
    await page.locator("#filtro-situacao").selectOption("");
    await expect(botao(page, texto)).toBeVisible();
  });
  for (const estado of ["erro", "antiga"]) {
    test(`${tema} · preserva título e descrição na edição · ${estado}`, async ({ page }) => {
      await abrir(page, estado, tema);
      await botao(page, titulo).click();
      const campo = dialogo(page).getByLabel("Título", { exact: true });
      const descricao = dialogo(page).getByLabel("Descrição");
      const novo = "Ajustar o roteiro da oficina";
      await campo.fill(novo);
      await descricao.fill("Separar cinco minutos para perguntas.");
      await botao(page, "Salvar").click();
      if (estado === "erro")
        await expect(dialogo(page).getByRole("alert")).toContainText("Não foi salvo");
      else await expect(dialogo(page).getByText(/Agora: Revisar os horários/)).toBeVisible();
      await expect(campo).toHaveValue(novo);
      await expect(descricao).toHaveValue("Separar cinco minutos para perguntas.");
      await foto(page, tema, estado === "erro" ? "erro-editar" : "versao-antiga");
      if (estado === "antiga") await page.getByRole("radio", { name: /Manter meu valor/ }).check();
      await botao(page, estado === "erro" ? "Tentar de novo" : "Confirmar e salvar").click();
      await expect(dialogo(page)).toBeHidden();
      await botao(page, novo).click();
      await expect(descricao).toHaveValue("Separar cinco minutos para perguntas.");
    });
  }
  test(`${tema} · quadro sem gravação e com versão antiga`, async ({ page }) => {
    for (const cenario of ["erro", "antiga"]) {
      await page.context().setOffline(false);
      await abrir(page, cenario, tema);
      await botao(page, "Quadro").click();
      await botao(page, `Mover ${titulo}`).focus();
      for (const tecla of ["Space", "ArrowRight", "Space"]) await page.keyboard.press(tecla);
      const repetir = botao(page, "Tentar de novo");
      const coluna = (name: string) => page.getByRole("region", { name, exact: true });
      if (cenario === "erro") {
        await expect(page.getByRole("alert")).toContainText("Não foi salvo");
        await expect(repetir).toHaveCount(1);
        await foto(page, tema, "erro-quadro");
        await repetir.click();
        await expect(
          coluna("Em andamento").getByRole("button", { name: titulo, exact: true }),
        ).toBeVisible();
      } else {
        await expect(page.getByRole("alert")).toContainText("Confira a lista");
        await expect(repetir).toHaveCount(0);
        await expect(
          coluna("A fazer").getByText("Revisar os horários da oficina", { exact: true }),
        ).toBeVisible();
      }
    }
  });
  test(`${tema} · vazio, carregando e três impedimentos`, async ({ page }) => {
    for (const [estado, texto] of [
      ["vazio", "Nenhuma tarefa nesta lista."],
      ["carregando", "Carregando tarefas…"],
      ["chave_perdida", "A chave que abre"],
      ["banco_ilegivel", "Não foi possível ler"],
      ["versao_mais_nova", "Atualize o app"],
    ] as const) {
      await page.context().setOffline(false);
      await abrir(page, estado, tema);
      await expect(page.getByText(texto)).toBeVisible();
      if (estado !== "vazio" && estado !== "carregando")
        await expect(page.locator("button,a,nav")).toHaveCount(0);
      await foto(page, tema, estado);
    }
  });
  test(`${tema} · 10 mil tarefas, rolagem e expansão`, async ({ page }, info) => {
    await abrir(page, "muitas", tema);
    await expect(page.locator(".tarefas-linha")).toHaveCount(100);
    const numeros = await page.locator("main").evaluate(async (el) => {
      const inicio = performance.now();
      const tempos: number[] = [];
      for (let i = 0; i <= 60; i++) {
        tempos.push(await new Promise<number>((ok) => requestAnimationFrame(ok)));
        el.scrollTop = i * 48;
      }
      const intervalos = tempos
        .slice(1)
        .map((t, i) => t - (tempos[i] ?? t))
        .sort((a, b) => a - b);
      return {
        inicio,
        distancia: el.scrollTop,
        p50: intervalos[29],
        p95: intervalos[56],
        max: intervalos[59],
      };
    });
    expect(numeros.distancia).toBeGreaterThan(2000);
    console.log(JSON.stringify({ tema, motor: info.project.name, ...numeros }));
    await info.attach("diagnosticos-das-capturas.txt", {
      body: `${JSON.stringify({ tema, motor: info.project.name, ...numeros })}\n`,
      contentType: "text/plain",
    });
    await foto(page, tema, "dez-mil");
    await page.getByRole("button", { name: /Mostrar mais Sem data/ }).click();
    await expect(page.locator(".tarefas-linha")).toHaveCount(200);
    await botao(page, "Quadro").click();
    await expect(page.locator(".quadro-contagem").first()).toHaveText("10000");
    await foto(page, tema, "quadro-dez-mil");
  });
}

