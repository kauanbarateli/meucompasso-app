// capturas: MC30-01MS25B --project=next
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";

import { subirComCofre } from "./servico-com-cofre.ts";

const layout: unknown[] = [];
// Somente na prova. Mesma compilação, relógio real, ID aleatório sem conta.
test.use({
  baseURL: async ({ baseURL }, use) => {
    if (process.env.CAPTURAS !== "1") return use(baseURL);
    const service = await subirComCofre("start", crypto.randomUUID());
    const before = process.env.APP_ORIGEM ?? "";
    process.env.APP_ORIGEM = service.origem;
    try {
      await use(service.origem);
    } finally {
      process.env.APP_ORIGEM = before;
      await service.parar();
    }
  },
});
test.beforeEach(async ({ casca, page }) => {
  await page.clock.setFixedTime(new Date());
  test.skip(casca !== "next", "As capturas, a central e a busca usam o serviço desta execução.");
});

async function checkView(page: Page, tela: string, estado: string, dialogs: number) {
  await page.evaluate(() => document.fonts.ready.then(() => window.scrollTo(0, 0)));
  for (const tema of ["claro", "grafite"] as const) {
    await page.emulateMedia({
      colorScheme: tema === "claro" ? "light" : "dark",
      reducedMotion: "reduce",
    });
    await page.evaluate(
      (value) => document.documentElement.setAttribute("data-mc-theme", value),
      tema,
    );
    for (const largura of [1440, 390]) {
      await page.setViewportSize({ width: largura, height: largura === 390 ? 844 : 900 });
      if (estado === "preferencias") {
        const block = page
          .locator(".bloco")
          .filter({
            has: page.getByRole("checkbox", { name: "Avisos de contas a pagar", exact: true }),
          });
        await block.evaluate((b) => b.scrollIntoView({ block: "center", behavior: "instant" }));
        const spacing = await block.locator(".selecao").evaluateAll((nodes) => {
          const boxes = nodes.map((n) => n.getBoundingClientRect());
          return boxes
            .slice(1)
            .map((b, i) => ({
              y: b.top - (boxes[i]?.bottom ?? 0),
              x: b.left - (boxes[i]?.right ?? 0),
            }));
        });
        layout.push({ tema, largura, spacing });
      }
      const context = `${tela} · ${estado} · ${tema} · ${largura}`;
      await expect(page.locator("dialog[open]"), context).toHaveCount(dialogs);
      expect
        .soft(await page.evaluate(() => document.documentElement.scrollWidth), context)
        .toBeLessThanOrEqual(largura);
      const overflow = await page
        .locator("dialog[open], .capturas")
        .evaluateAll((elements) =>
          elements.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className),
        );
      expect.soft(overflow, context).toEqual([]);
      await capturarParaAprovacao(
        page,
        { ticket: "MS-25", titulo: tela, tela, estado, tema, largura },
        {
          fullPage: false,
          diretorio: fileURLToPath(new URL("../../../test-results/fidelidade/", import.meta.url)),
        },
      );
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

const searchKey = async (page: Page) =>
  (await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.userAgent))) ? "Meta+k" : "Control+k";
const captureKey = "Alt+Shift+KeyC";

test("a captura mantém o rascunho e escolhe o destino na mesma janela", async ({ page, app }) => {
  await app.abrir();
  await expect(page.locator("html[data-vigia]")).toBeAttached();
  const capture = page.getByRole("dialog", { name: "Capturar", exact: true });
  const field = capture.getByLabel("O que você quer guardar?");
  const note = "Perguntar se a sala maior está livre para a oficina de sábado";
  await page.keyboard.press(captureKey);
  await field.fill(note);
  await page.keyboard.press(await searchKey(page));
  await expect(field).toHaveValue(note);
  await capture.getByRole("button", { name: "Escolher destino" }).click();
  await expect(capture.getByRole("button", { name: "Livro" })).toBeVisible();
  await checkView(page, "Capturas", "destinos", 1);
  await page.keyboard.press("Escape");
  await expect(field).toHaveValue(note);
  const choose = (name: string) => capture.getByRole("button", { name, exact: true }).click();
  await choose("Escolher destino");
  await choose("Livro");
  const title = capture.getByLabel("Título do livro");
  await title.fill("Um sábado de oficina");
  await choose("Destino: Livro");
  await choose("Tarefa");
  await choose("Destino: Tarefa");
  await choose("Livro");
  await expect(title).toHaveValue("Um sábado de oficina");
  await choose("Sem destino");
  await expect(field).toHaveValue(note);
  await choose("Salvar");
  await expect(capture).toHaveCount(0);
  await page.keyboard.press(captureKey);
  await field.fill("Medir as estantes");
  await page.keyboard.press("Control+Enter");
  await expect(capture).toHaveCount(0);
  await page.goto(ENDERECOS.capturas);
  const pending = page.getByRole("region", { name: "Pendentes" });
  await expect(pending.getByText(note)).toBeVisible();
  await expect(pending.getByText("Medir as estantes")).toBeVisible();
  await checkView(page, "Capturas", "pendentes", 0);
  const edit = pending
    .getByRole("listitem")
    .filter({ hasText: note })
    .getByRole("button", { name: "Editar" });
  await edit.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Editar captura" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(edit).toBeFocused();
});

test("o valor no nome de uma conta fica fora da lista, do detalhe e do leitor de tela", async ({
  page,
  app,
}) => {
  const now = new Date();
  const when = new Date(now.getTime() + 3_600_000).toISOString();
  const rows = [
    ["contaapagar", "Internet R$ 987,65"],
    ["tarefa", "Confirmar o horário da oficina"],
    ["compromisso", "Encontro de leitura"],
  ].map(([tipo, titulo]) => ({
    id: crypto.randomUUID(),
    version: 1,
    tipo,
    item: crypto.randomUUID(),
    titulo,
    horario: when,
    devido: when,
    adiado: false,
    atrasado: false,
    visto: false,
  }));
  // A central também atualiza o sino em segundo plano. Responda sem deixar
  // uma requisição ao serviço em andamento quando o teste termina em Ajustes.
  const inbox = "**/api/v1/consultas/centralDeAvisos**";
  await page.route(inbox, (route) =>
    route.fulfill({
      json: {
        data: {
          agora: now.toISOString(),
          fuso: "America/Sao_Paulo",
          proximos: rows,
          historico: [],
          naoVistos: 0,
          tipos: [
            { tipo: "contaapagar", rotulo: "Contas a pagar", ligado: true },
            { tipo: "tarefa", rotulo: "Tarefas", ligado: true },
            { tipo: "compromisso", rotulo: "Compromissos", ligado: true },
          ],
        },
      },
    }),
  );
  await app.abrir();
  const bell = page.getByRole("button", { name: /^Avisos(?:,|$)/ });
  await bell.click();
  const dialog = page.getByRole("dialog", { name: "Central de avisos" });
  await expect(dialog.getByText("Confirmar o horário da oficina")).toBeVisible();
  const first = dialog.getByRole("listitem").first().getByRole("button");
  await expect(first).toHaveAccessibleName(/Conta a pagar/i);
  const hidden = async () => {
    expect(await dialog.innerHTML()).not.toContain("987,65");
    expect(await dialog.ariaSnapshot()).not.toContain("987,65");
    await expect(page.locator("dialog[open]")).toHaveCount(1);
  };
  await hidden();
  await checkView(page, "Avisos", "proximos", 1);
  await first.focus();
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("button", { name: "Abrir conta" })).toBeVisible();
  await page.keyboard.press(captureKey);
  await hidden();
  await checkView(page, "Avisos", "detalhe", 1);
  await dialog.getByRole("button", { name: "Voltar", exact: true }).click();
  await expect(first).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(bell).toBeFocused();
  await page.unroute(inbox);
  await page.keyboard.press("Enter");
  await dialog.getByRole("button", { name: "Preferências" }).click();
  await expect(page).toHaveURL(/\/ajustes\/avisos$/);
  const prefs = page
    .locator(".bloco")
    .filter({ has: page.getByRole("heading", { name: "Avisos", exact: true }) })
    .filter({ has: page.getByRole("checkbox", { name: "Avisos de contas a pagar", exact: true }) });
  await expect(prefs).toBeVisible({ timeout: 15000 });
  await expect(
    prefs.getByRole("checkbox", { name: "Avisos de tarefas", exact: true }),
  ).toBeVisible();
  await checkView(page, "Avisos", "preferencias", 0);
  await test
    .info()
    .attach("diagnosticos-das-capturas.txt", {
      body: JSON.stringify(layout, null, 2),
      contentType: "text/plain",
    });
  await expect(page.locator("dialog[open]")).toHaveCount(0);
});

test("a busca conserva o foco, a seleção pelo teclado e uma única janela", async ({
  page,
  app,
}) => {
  await app.abrir();
  await expect(page.locator("html[data-vigia]")).toBeAttached();
  await app.tarefaDeOntem("Aurora • escolher papel");
  await app.tarefaDeOntem("Aurora • revisar a capa");
  const origin = page.getByRole("button", { name: "Buscar", exact: true });
  await origin.focus();
  await page.keyboard.press(await searchKey(page));
  const field = page.getByRole("combobox", { name: "Buscar no aplicativo" });
  await expect(field).toBeFocused();
  await page.keyboard.type("Aurora");
  const results = page.getByRole("option", { name: /Aurora/ });
  await expect(results).toHaveCount(2, { timeout: 15_000 });
  await page.keyboard.press("ArrowDown");
  await expect(results.nth(1)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press(captureKey);
  await expect(field).toHaveValue("Aurora");
  await checkView(page, "Busca", "resultados", 1);
  await expect(field).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(results.first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(origin).toBeFocused();
});

test("a recusa de acesso esconde os avisos e os destinos das capturas", async ({ page, app }) => {
  await app.abrir();
  await page.route(/\/api\/v1\/consultas\/(centralDeAvisos|capturas)\b/, (route) =>
    route.fulfill({
      status: 403,
      json: { error: { code: "sem_permissao", message: "Sem permissão." } },
    }),
  );
  await page.getByRole("button", { name: /^Avisos(?:,|$)/ }).click();
  const dialog = page.getByRole("dialog", { name: "Central de avisos" });
  await expect(dialog.getByText("Você não tem permissão para ver os avisos.")).toBeVisible();
  await expect(dialog.getByRole("listitem")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Preferências" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.goto(ENDERECOS.capturas);
  await expect(page.getByText("Este acesso não pode ver as capturas.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Destinos" })).toHaveCount(0);
});

test("a busca preserva a consulta na falha e ao perder acesso", async ({ page, app }) => {
  await app.abrir();
  let blocked = false;
  await page.route("**/api/v1/consultas/buscar", (route) =>
    route.fulfill({
      status: blocked ? 403 : 503,
      json: {
        error: { code: blocked ? "sem_permissao" : "indisponivel", message: "Falha sintética." },
      },
    }),
  );
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  const field = page.getByRole("combobox", { name: "Buscar no aplicativo" });
  await field.fill("encontro de leitura");
  const dialog = page.getByRole("dialog", { name: /^Buscar no / });
  await expect(dialog.getByText("Não foi possível buscar.")).toBeVisible();
  blocked = true;
  const retry = dialog.getByRole("button", { name: "Tentar de novo" });
  await retry.click();
  await expect(dialog.getByText("Este acesso não permite buscar.")).toBeVisible();
  await expect(field).toHaveValue("encontro de leitura");
  await expect(retry).toHaveCount(0);
});

test("Ver mais conserva o foco e aponta o primeiro item novo mesmo no segundo grupo", async ({
  page,
  app,
}) => {
  await app.abrir();
  const item = (texto: string) => ({
    id: crypto.randomUUID(),
    titulo: [{ texto, destaque: true }],
    trecho: [],
    origem: null,
  });
  const tasks = {
    tipo: "tarefa",
    nome: "Tarefas",
    destino: { tela: "/tarefas", parametro: "tarefa" },
    mais: false,
    itens: [item("Clube de escrita")],
  };
  const notes = {
    tipo: "nota",
    nome: "Notas",
    destino: { tela: "/notas", parametro: "nota" },
    mais: true,
    itens: [item("Clube de música")],
  };
  const extra = [item("Clube de leitura"), item("Clube de teatro")];
  await page.route("**/api/v1/consultas/buscar", (route) => {
    const expanded = route.request().postDataJSON().grupo === "nota";
    return route.fulfill({
      json: {
        data: {
          grupos: expanded
            ? [{ ...notes, mais: false, itens: [...notes.itens, ...extra] }]
            : [tasks, notes],
          desativados: [],
          preparando: false,
          incompleta: false,
        },
      },
    });
  });
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  const field = page.getByRole("combobox", { name: "Buscar no aplicativo" });
  await field.fill("Clube");
  const more = page.getByRole("option", { name: /Ver mais em Notas/ });
  await expect(more).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(more).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("option", { name: /Clube de leitura/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(field).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("option", { name: /Clube de teatro/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});
