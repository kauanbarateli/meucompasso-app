// capturas: mc30-01ms37p2final --project=next
import { resolve } from "node:path";
import type { Page } from "@playwright/test";
import { test, expect } from "./casca.ts";
import { subirComCofre } from "./servico-com-cofre.ts";
test.use({
  baseURL: async ({ baseURL }, use, info) => {
    if (info.project.name !== "next" || process.env.CAPTURAS !== "1") return use(baseURL);
    const server = await subirComCofre("start", crypto.randomUUID());
    try {
      await use(server.origem);
    } finally {
      await server.parar();
    }
  },
});
test.beforeEach(async ({ page, app }) => {
  test.setTimeout(150_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await app.abrir("America/Sao_Paulo");
});
const after = true;
const btn = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const link = (page: Page, name: string) => page.getByRole("link", { name, exact: true });
const size = async (page: Page) => page.setViewportSize({ width: 1440, height: 900 });
const settle = async (page: Page) =>
  page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
async function shots(page: Page, screen: string, editor = false, lower = false) {
  const surface = test.info().project.name.startsWith("mac") ? "Mac" : "Site";
  const frames =
    screen === "erro"
      ? [
          [320, 740],
          [390, 740],
          [900, 600],
        ]
      : editor
        ? [
            [1440, 900],
            [1024, 768],
            [1024, 740],
            [1440, 740],
            [900, 740],
            [320, 740],
            [390, 740],
            [900, 600],
          ]
        : [
            [1440, 900],
            [1024, 768],
            [900, 600],
          ];
  for (const theme of ["claro", "grafite"]) {
    await page.emulateMedia({
      reducedMotion: "reduce",
      colorScheme: theme === "grafite" ? "dark" : "light",
    });
    await page.evaluate((t) => (document.documentElement.dataset.mcTheme = t), theme);
    for (const [width = 1440, height = 900] of frames) {
      await page.setViewportSize({ width, height });
      await page.evaluate(
        (bottom) =>
          window.scrollTo({
            top: bottom ? document.documentElement.scrollHeight : 0,
            behavior: "instant",
          }),
        lower,
      );
      if (editor)
        await page.locator("dialog[open]").evaluate((el) => {
          el.scrollTop = 0;
          for (const e of el.querySelectorAll("*")) e.scrollTop = 0;
        });
      await settle(page);
      const path = resolve(
        process.cwd(),
        "../../test-results/fidelidade/MS37B",
        surface,
        screen + "-" + theme + "-" + width + "x" + height + ".png",
      );
      if (process.env.CAPTURAS === "1") await page.screenshot({ path, animations: "disabled" });
      const delta = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (after) expect.soft(delta, screen).toBeLessThanOrEqual(0);
      if (
        (screen === "projetos" || screen === "arquivados") &&
        surface === "Mac" &&
        width === 1024
      ) {
        const restore = btn(page, "Restaurar");
        const capture = page.locator(".captura-flutuante");
        const r = await restore.boundingBox(),
          c = await capture.boundingBox();
        expect(r).not.toBeNull();
        expect(c).not.toBeNull();
        if (r && c) expect.soft(r.x + r.width + 8).toBeLessThanOrEqual(c.x);
        expect
          .soft(
            await restore.evaluate((el) => {
              const rect = el.getBoundingClientRect();
              return [rect.left + 12, rect.right - 12].every((x) =>
                [rect.top + 3, rect.bottom - 3].every((y) =>
                  el.contains(document.elementFromPoint(x, y)),
                ),
              );
            }),
          )
          .toBe(true);
      }
      if (editor) {
        const save = page
          .locator("dialog[open]")
          .getByRole("button", { name: "Salvar", exact: true });
        const measure = () =>
          save.evaluate((el) => {
            const r = el.getBoundingClientRect();
            return {
              y: r.top,
              end: r.bottom,
              full: [r.left + 16, r.right - 16].every((x) =>
                [r.top + 2, r.bottom - 2].every((y) =>
                  el.contains(document.elementFromPoint(x, y)),
                ),
              ),
            };
          });
        const first = await measure();
        if (!first.full) {
          await save.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
          await settle(page);
          if (process.env.CAPTURAS === "1")
            await page.screenshot({
              path: path.replace(".png", "-fim.png"),
              animations: "disabled",
            });
        }
        const last = await measure();
        console.log(JSON.stringify({ screen, surface, width, height, theme, first, last }));
        if (after) {
          expect.soft(last.full, "Salvar inteiro").toBe(true);
          await save.click({ trial: true, timeout: 3000 });
        }
      }
    }
  }
  await size(page);
  await page.evaluate(() => window.scrollTo(0, 0));
}
test("01 Hábitos e ações ao editar", async ({ page, app }) => {
  await btn(page, "Novo hábito").click();
  const form = page.getByRole("dialog", { name: "Novo hábito" });
  await form.getByLabel("Nome do hábito").fill("Caminhar");
  await form.getByRole("radio", { name: "Dias da semana" }).check();
  for (const name of ["Segunda-feira", "Quarta-feira", "Sexta-feira"])
    await form.getByRole("checkbox", { name }).check();
  await app.enviando(() => form.getByRole("button", { name: "Salvar" }).click());
  await link(page, "Ver hábitos").click();
  await btn(page, "Caminhar: editar").waitFor();
  await shots(page, "habitos");
  await shots(page, "habitos-fim", false, true);
  await btn(page, "Caminhar: editar").click();
  const editar = page.getByRole("dialog", { name: "Editar hábito" });
  await expect(editar.getByRole("checkbox", { name: "Quarta-feira" })).toBeChecked();
  await shots(page, "editar", true);
  for (const name of ["Segunda-feira", "Quarta-feira", "Sexta-feira"])
    await editar.getByRole("checkbox", { name }).uncheck();
  await editar.getByRole("button", { name: "Salvar" }).click();
  await expect(editar.getByRole("alert")).toHaveText("Escolha pelo menos um dia.");
  await shots(page, "erro", true);
  for (const name of ["Segunda-feira", "Quarta-feira", "Sexta-feira"])
    await editar.getByRole("checkbox", { name }).check();

  await page.keyboard.press("Escape");
  await expect(editar).toBeHidden();
});
test("02 Painel", async ({ page }) => {
  await btn(page, "Novo hábito").waitFor();
  await link(page, "Ver hábitos").waitFor();
  await shots(page, "painel");
  await shots(page, "painel-fim", false, true);
});
test("03 Agenda", async ({ page }) => {
  await link(page, "Agenda").click();
  await expect(page.getByRole("region", { name: "Grade semanal" })).toBeVisible();
  await shots(page, "agenda");
  await btn(page, "Mês").click();
  await expect(page.getByRole("region", { name: "Calendário mensal" })).toBeVisible();
  await shots(page, "mes");
  await shots(page, "mes-fim", false, true);
});
test("04 Drive sem armazenamento", async ({ page }, info) => {
  const data = { items: [], total_bytes: 0, trash_bytes: 0, uploads_available: false };
  if (info.project.name.startsWith("mac"))
    await page.evaluate((data) => {
      const w = window as any;
      const channel = w.webkit.messageHandlers.ponte;
      const previous = channel.postMessage.bind(channel);
      channel.postMessage = async (p: any) =>
        p.type === "consultar" && p.name === "drive"
          ? { contract: "ponte-mac/v1", ok: true, data }
          : previous(p);
    }, data);
  else await page.route("**/api/v1/consultas/drive*", (r) => r.fulfill({ json: { data } }));
  await btn(page, "Abrir menu").click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Drive", exact: true }).click();
  await expect(btn(page, "Adicionar arquivo")).toBeDisabled();
  await expect(page.locator(".drive-recado").first()).toBeVisible();
  await shots(page, "arquivos");
  await shots(page, "arquivos-fim", false, true);
});
test("05 Projetos", async ({ page }) => {
  const mac = test.info().project.name.startsWith("mac");
  if (mac)
    await page.evaluate(() => {
      const w = window as any;
      const handler = w.webkit.messageHandlers.ponte;
      const send = handler.postMessage.bind(handler);
      handler.postMessage = async (p: any) =>
        p.type === "consultar" && p.name === "materiaisRecentes"
          ? { contract: "ponte-mac/v1", ok: true, data: { materiais: [] } }
          : send(p);
    });
  await link(page, "Projetos").click();
  await expect(page.getByText("Nenhum material ligado a projetos.")).toBeVisible();
  await btn(page, "Novo projeto").waitFor();
  await shots(page, "projetos-vazio");
  await btn(page, "Novo projeto").click();
  const janela = page.getByRole("dialog", { name: "Novo projeto" });
  const nome = "Oficina de aquarela e desenho de observação";
  await janela.getByLabel("Nome do projeto").fill(nome);
  await shots(page, "novo-projeto");
  if (mac) {
    await janela.getByLabel("Nome do projeto").fill("");
    await janela.getByRole("button", { name: "Cancelar" }).click();
    const discard = page.getByRole("button", { name: "Descartar", exact: true });
    if (await discard.count()) await discard.click();
    await expect(janela).toBeHidden();
    await link(page, "Painel").click();
    await btn(page, "Novo hábito").waitFor();
    await page.evaluate((nome) => {
      const projeto = {
        id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0c01",
        version: 1,
        nome,
        arquivado: false,
        capa_id: null,
        capa_pendente_id: null,
        folhas: [],
        progresso: { concluidas: 0, contam: 0, canceladas: 0, porcentagem: null },
        proxima: null,
      };
      window.memoria.projetosDeProva = {
        hoje: "2026-03-16",
        projetos: [
          projeto,
          {
            ...projeto,
            id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0c03",
            nome: "Caderno",
            arquivado: true,
          },
        ],
        entregas: [],
      };
      window.memoria.projetoDeProva = {
        hoje: "2026-03-16",
        projeto: { ...projeto, inicio: "2026-03-16" },
        tarefas: [],
        semProjeto: [],
      };
    }, nome);
    await link(page, "Projetos").click();
    await page.getByRole("button", { name: /Pasta Oficina/ }).click();
    await btn(page, "Abrir projeto " + nome).click();
  } else await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("heading", { level: 1, name: nome, exact: true })).toBeVisible();
  await shots(page, "detalhe");
  await page.getByRole("button", { name: /Todos os projetos/ }).click();
  await page.getByRole("button", { name: /Pasta Oficina/ }).waitFor();
  await shots(page, "projetos");
  if (mac) await shots(page, "arquivados", false, true);
});
