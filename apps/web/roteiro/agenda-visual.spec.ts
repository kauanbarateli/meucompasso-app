// capturas: MC30-01MS11B --project=memoria
import { fileURLToPath } from "node:url";
import { projetarSemana } from "@app/agenda/dominio";
import { diaCivil, fuso, somarDias } from "@app/base/tempo";
import type { Page } from "@playwright/test";
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";

test.use({ locale: "pt-BR", timezoneId: "America/Sao_Paulo" });

const diretorio = fileURLToPath(new URL("../../../test-results/fidelidade/", import.meta.url));

async function capturarSemana(page: Page, estado: string) {
  if (process.env.CAPTURAS !== "1") return;
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  for (const tema of ["claro", "grafite"] as const) {
    await page.emulateMedia({
      colorScheme: tema === "claro" ? "light" : "dark",
      reducedMotion: "reduce",
    });
    await page.evaluate(
      (nome) => document.documentElement.setAttribute("data-mc-theme", nome),
      tema,
    );
    if (estado !== "semana") continue;
    await page.setViewportSize({ width: 390, height: 900 });
    await page.evaluate(() =>
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }),
    );
    const list = page.getByRole("region", { name: "Compromissos por dia" });
    await capturarParaAprovacao(
      page,
      { ticket: "MS-11", titulo: "Agenda", tela: "agenda", estado: "fim", tema, largura: 390 },
      { diretorio, fullPage: false },
    );
    for (const name of [/^Caminhada/, /^Viagem de ônibus/]) {
      const item = list.getByRole("button", { name });
      await expect(item).toBeInViewport({ ratio: 1 });
      const free = await item.evaluate((node) => {
        const box = node.getBoundingClientRect();
        return [0.1, 0.5, 0.9].every((offset) =>
          node.contains(
            document.elementFromPoint(box.x + box.width * offset, box.y + box.height / 2),
          ),
        );
      });
      expect.soft(free).toBe(true);
    }
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.setViewportSize({ width: 1440, height: 900 });
  }
}

test("Calendários muda o dia da criação pelo teclado e protege o texto ao trocar de tipo", async ({
  page,
  app,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await app.abrir("America/Sao_Paulo");
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 900 });
  const calendarios = page.getByRole("button", { name: "Calendários", exact: true });
  await calendarios.press("Enter");
  const sexta = page.getByRole("button", { name: /^Sexta-feira/ });
  await sexta.press("Space");
  await expect(sexta).toHaveAttribute("aria-pressed", "true");
  await calendarios.press("Enter");
  const novo = page.getByRole("button", { name: /^Novo evento/ });
  await expect(novo).toHaveCount(1);
  await expect(novo).toBeEnabled();
  await novo.press("Enter");
  const janela = page.getByRole("dialog", { name: "Novo evento" });
  const semana = diaCivil(new URL(page.url()).searchParams.get("semana") ?? "");
  await expect(janela.getByLabel("Data", { exact: true })).toHaveValue(somarDias(semana, 4));
  const titulo = janela.getByLabel("Título", { exact: true });
  await titulo.fill("Encontro de leitura");
  await janela.getByRole("button", { name: "Mais opções" }).click();
  const tipo = janela.getByLabel("Tipo", { exact: true });
  await tipo.selectOption("reserva");
  await page.keyboard.press("Escape");
  await janela.getByRole("button", { name: "Continuar editando" }).click();
  await tipo.selectOption("evento");
  await expect(titulo).toHaveValue("Encontro de leitura");
});

test("grade sólida e lista da semana mostram os mesmos eventos, sem repetir os que cruzam a meia-noite", async ({
  page,
  app,
  casca,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await app.abrir("America/Sao_Paulo");
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await expect(page.getByText("Nenhum compromisso nesta semana.")).toBeVisible();
  await capturarSemana(page, "vazia");
  await page.setViewportSize({ width: 1440, height: 900 });
  const eventos = [
    [0, 9, "Planejamento", "meetings"],
    [0, 14, "Revisão de texto", "work"],
    [1, 11, "Consulta", "personal"],
    [2, 9, "Clube de leitura", "study"],
    [3, 14, "Reunião da equipe", "meetings"],
    [4, 16, "Fechar relatório", "work"],
    [5, 10, "Caminhada", "personal"],
    [5, 23, "Viagem de ônibus", "personal"],
  ] as const;
  const inicio = diaCivil(new URL(page.url()).searchParams.get("semana") ?? "");
  const zona = fuso("America/Sao_Paulo");
  const semana = eventos.map(([dia, hora, title, category], indice) => ({
    id: `00000000-0000-4000-8000-00000000001${indice}`,
    title,
    category,
    version: 1,
    exceptions_version: 0,
    recurrence: null,
    exceptions: [],
    schedule: {
      date: somarDias(inicio, dia),
      time: `${String(hora).padStart(2, "0")}:00`,
      duration_minutes: hora === 23 ? 120 : 60,
      time_zone: zona,
    },
  }));
  if (casca === "memoria") {
    // A página de prova lê os eventos da aba ao recarregar, sem conta ou servidor de dados.
    await page.evaluate((eventos) => {
      const estado = JSON.parse(sessionStorage.getItem("roteiro") ?? "{}");
      sessionStorage.setItem("roteiro", JSON.stringify({ ...estado, eventos }));
    }, semana);
  } else {
    await page.route("**/api/v1/consultas/semanaDaAgenda*", async (rota) => {
      const resposta = await rota.fetch();
      const corpo = await resposta.json();
      corpo.data.occurrences = projetarSemana(semana, inicio, zona).occurrences.map((item) => ({
        ...item,
        has_description: false,
      }));
      await rota.fulfill({ response: resposta, json: corpo });
    });
  }
  await page.reload();
  const grade = page.getByRole("region", { name: "Grade semanal" });
  const compromisso = grade.getByRole("button", { name: /^Planejamento/ });
  await expect(compromisso).toBeVisible();
  await expect(grade.getByRole("button", { name: /^Viagem de ônibus/ })).toHaveCount(2);
  for (const alvo of [grade, compromisso]) {
    await expect(alvo).toHaveCSS("backdrop-filter", "none");
    await expect(alvo).toHaveCSS("background-color", /^rgb\(/);
  }
  await capturarSemana(page, "semana");
  await page.setViewportSize({ width: 390, height: 900 });
  const lista = page.getByRole("region", { name: "Compromissos por dia" });
  await expect(grade).toBeHidden();
  await expect(lista.getByRole("button")).toHaveCount(eventos.length);
  await expect(lista.getByRole("button", { name: /^Viagem de ônibus/ })).toHaveCount(1);
  await expect(lista.getByRole("button", { name: /^Consulta/ })).toHaveAccessibleName(
    /Terça-feira/,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("perder a permissão esconde a semana sem apagar o que estava em edição", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A resposta sem permissão vem da API.");
  await app.abrir();
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  const novo = page.getByRole("button", { name: "Novo evento", exact: true });
  await novo.click();
  const janela = page.getByRole("dialog", { name: "Novo evento" });
  const titulo = janela.getByLabel("Título", { exact: true });
  await titulo.fill("Evento restrito");
  await janela.getByRole("button", { name: "Salvar compromisso" }).click();
  await expect(page.getByRole("button", { name: /^Evento restrito/ })).toBeVisible();
  await novo.click();
  await titulo.fill("Rascunho em andamento");
  await page.route("**/api/v1/consultas/semanaDaAgenda*", (rota) =>
    rota.fulfill({
      status: 403,
      json: { error: { code: "sem_permissao", message: "Sem permissão." } },
    }),
  );
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(janela.getByText("Seu acesso atual não permite ler a Agenda.")).toBeVisible();
  await expect(titulo).toHaveValue("Rascunho em andamento");
  await expect(page.locator(".agenda-evento")).toHaveCount(0);
  await expect(page.locator(".agenda-novo-evento")).toBeDisabled();
});
