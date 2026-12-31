/** Buscar pelo menu e pelo teclado, abrir o original e voltar, como a pessoa faz (MC23-01). */
import { documentoDoTexto } from "@app/notas/dominio";
import type { Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { type Casca, expect, test } from "./casca.ts";

test.beforeEach(({ casca }) => {
  test.skip(casca !== "next", "A busca lê no serviço.");
});

const janela = (page: Page) => page.getByRole("dialog", { name: /^Buscar no / });
const campo = (page: Page) => page.getByRole("combobox", { name: "Buscar no aplicativo" });
const botao = (page: Page) => page.getByRole("button", { name: "Buscar", exact: true });
const opcao = (page: Page, nome: RegExp) => janela(page).getByRole("option", { name: nome });
/** O índice se monta num trabalho depois do comando: a primeira resposta pode vir sem ele. */
const DEPOIS_DA_FILA = { timeout: 15_000 };

const atalho = async (page: Page) =>
  (await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.userAgent))) ? "Meta+k" : "Control+k";

/** Cria por fora da tela, como outro aparelho da mesma conta. */
async function criar(
  page: Page,
  app: Casca,
  command: string,
  campos: Record<string, unknown>,
): Promise<string> {
  const id = crypto.randomUUID();
  const resposta = await page.request.post("/api/v1/comandos", {
    headers: { ...app.cabecalhos(), origin: new URL(page.url()).origin },
    data: {
      contract: "sync/v1",
      command,
      operation_id: crypto.randomUUID(),
      entity_id: id,
      observed_version: null,
      after: null,
      changes: Object.fromEntries(Object.entries(campos).map(([nome, next]) => [nome, { next }])),
      created_at: new Date().toISOString(),
    },
  });
  expect((await resposta.json()).receipt.result).toBe("applied");
  return id;
}

async function comRegistros(page: Page, app: Casca) {
  await app.abrir();
  await expect(page.locator("html[data-vigia]")).toBeAttached();
  await criar(page, app, "criarTarefa", {
    title: "Revisar tipografia",
    description: "",
    due_on: null,
  });
  await criar(page, app, "criarNota", {
    title: "Tipografia da capa",
    content: documentoDoTexto("Ensaio de hierarquia."),
    notebook_id: null,
  });
}

test("abre pelo menu com o foco no campo, e Esc devolve o foco", async ({ page, app }) => {
  await app.abrir();
  await botao(page).click();

  await expect(campo(page)).toBeFocused();
  await expect(janela(page).getByText("O que você abrir pela busca aparece aqui.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(janela(page)).toBeHidden();
  await expect(botao(page)).toBeFocused();
});

test("pelo teclado: acha sem acento, anda com as setas e abre a nota com Enter", async ({
  page,
  app,
}) => {
  await comRegistros(page, app);
  await page.keyboard.press(await atalho(page));
  await expect(campo(page)).toBeFocused();
  await page.keyboard.type("TIPOGRAF");

  const tarefa = opcao(page, /Revisar tipografia/);
  const nota = opcao(page, /Tipografia da capa/);
  await expect(tarefa).toHaveAttribute("aria-selected", "true", DEPOIS_DA_FILA);
  await expect(janela(page).getByRole("group", { name: "Notas" })).toBeVisible();
  await expect(janela(page).getByRole("status")).toContainText("2 resultados", DEPOIS_DA_FILA);
  await page.keyboard.press("ArrowDown");
  await expect(nota).toHaveAttribute("aria-selected", "true");
  await expect(campo(page)).toBeFocused();
  // O que se digita não vai para o endereço.
  expect(page.url()).not.toContain("TIPOGRAF");
  await page.keyboard.press("Enter");

  await expect(janela(page)).toBeHidden();
  await expect(page.getByRole("textbox", { name: "Título" })).toHaveValue("Tipografia da capa");
  await expect(page).toHaveURL(new RegExp(`${ENDERECOS.notas}$`));

  // Com a nota aberta, o atalho é do texto dela: a busca não abre por cima.
  await page.getByRole("textbox", { name: "Texto da nota" }).click();
  await page.keyboard.press(await atalho(page));
  await expect(janela(page)).toHaveCount(0);
});

test("o que foi aberto aparece nos recentes, e abre dali", async ({ page, app }) => {
  await comRegistros(page, app);
  await botao(page).click();
  await campo(page).fill("revisar");
  await opcao(page, /Revisar tipografia/).click(DEPOIS_DA_FILA);
  await expect(page).toHaveURL(new RegExp(ENDERECOS.tarefas));
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`${ENDERECOS.tarefas}$`));

  await page.keyboard.press(await atalho(page));
  await expect(opcao(page, /Revisar tipografia/)).toBeVisible();
});

test("com internet, avisa que arquivos do Google Drive ficam fora da busca", async ({
  page,
  app,
}) => {
  await app.abrir();
  await botao(page).click();
  await campo(page).fill("buscasintetica");
  const aviso = "Arquivos do Google Drive não entram nesta busca. Procure por eles no Drive.";
  await expect(janela(page).getByText(aviso, { exact: true })).toBeVisible();
  await expect(janela(page).getByRole("status")).toContainText(aviso);
});

test("com Notas desativado, diz isso sem mostrar o conteúdo", async ({ page, app }) => {
  await comRegistros(page, app);
  await criar(page, app, "criarEscolhaDeModulo", {
    module: "notas",
    hidden: false,
    disabled: true,
  });
  await botao(page).click();
  await campo(page).fill("tipografia");

  await expect(janela(page).getByText("Notas está desativado em Ajustes.")).toBeVisible();
  await expect(opcao(page, /Revisar tipografia/)).toBeVisible(DEPOIS_DA_FILA);
  await expect(janela(page).getByText("Tipografia da capa")).toHaveCount(0);
});

test("acha o filme da Biblioteca e leva o foco até ele", async ({ page, app }) => {
  await app.abrir();
  await expect(page.locator("html[data-vigia]")).toBeAttached();
  const filme = await criar(page, app, "criarFilme", {
    title: "Luz de julho",
    release_year: null,
    duration_minutes: 108,
    initial_minute: null,
  });
  await botao(page).click();
  await campo(page).fill("julho");
  await expect(opcao(page, /Luz de julho/)).toBeVisible(DEPOIS_DA_FILA);
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(new RegExp(`${ENDERECOS.biblioteca}$`));
  await expect(page.locator(`[data-obra="${filme}"]`)).toBeFocused();
});

test("obra criada depois da estante em cache recebe foco quando a releitura chega", async ({
  page,
  app,
}) => {
  await app.abrir();
  await expect(page.locator("html[data-vigia]")).toBeAttached();
  await criar(page, app, "criarFilme", {
    title: "Filme anterior",
    release_year: null,
    duration_minutes: 90,
    initial_minute: null,
  });
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  await expect(page.getByRole("button", { name: "Adicionar filme ou série" })).toBeEnabled();
  await expect(page.getByRole("heading", { name: "Filmes e séries" })).toBeVisible();
  await page.getByRole("link", { name: "Painel", exact: true }).click();
  const filme = await criar(page, app, "criarFilme", {
    title: "Filme da estante atrasada",
    release_year: null,
    duration_minutes: 108,
    initial_minute: null,
  });
  let liberar = () => {};
  let iniciou = () => {};
  const espera = new Promise<void>((resolver) => {
    liberar = resolver;
  });
  const consulta = new Promise<void>((resolver) => {
    iniciou = resolver;
  });
  await page.route("**/api/v1/consultas/estanteDaBiblioteca*", async (rota) => {
    iniciou();
    await espera;
    await rota.continue();
  });
  try {
    await botao(page).click();
    await campo(page).fill("estante atrasada");
    await expect(opcao(page, /Filme da estante atrasada/)).toBeVisible(DEPOIS_DA_FILA);
    await page.keyboard.press("Enter");
    await consulta;
    await expect(page.locator(".biblioteca-titulo h1")).toBeVisible();
    await expect(page.locator(`[data-obra="${filme}"]`)).toHaveCount(0);
  } finally {
    liberar();
  }
  await expect(page.locator(`[data-obra="${filme}"]`)).toBeFocused();
  await expect(page).toHaveURL(new RegExp(`${ENDERECOS.biblioteca}$`));
  await page.reload();
  await expect(page.locator(`[data-obra="${filme}"]`)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${ENDERECOS.biblioteca}$`));
});

test("antes da resposta do texto novo, Enter não abre o achado do anterior", async ({
  page,
  app,
}) => {
  await comRegistros(page, app);
  await botao(page).click();
  await campo(page).fill("revisar");
  await expect(opcao(page, /Revisar tipografia/)).toBeVisible(DEPOIS_DA_FILA);
  // A resposta do texto novo não chega durante o teste.
  await page.route("**/api/v1/consultas/buscar", () => {});
  await campo(page).fill("contrato");
  await page.keyboard.press("Enter");

  await expect(opcao(page, /Revisar tipografia/)).toHaveCount(0);
  await expect(janela(page)).toBeVisible();
});

test("Enter apertado antes da resposta abre o achado do texto escrito", async ({ page, app }) => {
  await comRegistros(page, app);
  // Uma vez, para o índice já estar montado quando a resposta for segurada.
  await botao(page).click();
  await campo(page).fill("hierarquia");
  await expect(opcao(page, /Tipografia da capa/)).toBeVisible(DEPOIS_DA_FILA);
  await campo(page).fill("");
  let soltar = () => {};
  const solta = new Promise<void>((pronto) => {
    soltar = pronto;
  });
  await page.route("**/api/v1/consultas/buscar", async (rota) => {
    await solta;
    await rota.continue();
  });

  await campo(page).fill("revisar");
  await page.keyboard.press("Enter");
  await expect(janela(page)).toBeVisible();
  soltar();

  await expect(janela(page)).toBeHidden();
  await expect(page).toHaveURL(new RegExp(ENDERECOS.tarefas));
});

test("abre o documento na fala encontrada", async ({ page, app }) => {
  const documento = "00000000-0000-4000-8000-000000000001";
  const fala = "00000000-0000-4000-8000-000000000002";
  const speakers = [{ id: "s1", label: "Pessoa sintética", labelStatus: "confirmed" }];
  await app.abrir();
  await page.route("**/api/v1/consultas/buscar", (rota) =>
    rota.fulfill({
      json: {
        data: {
          grupos: [
            {
              tipo: "fala_reuniao",
              nome: "Trechos de reunião",
              destino: { tela: "/drive", parametro: "transcricao" },
              mais: false,
              itens: [
                {
                  id: fala,
                  documento,
                  titulo: [{ texto: "Reunião sintética", destaque: false }],
                  trecho: [{ texto: "custos lado a lado", destaque: true }],
                  origem: "Pessoa sintética · 12:04",
                },
              ],
            },
          ],
          desativados: [],
          preparando: false,
          incompleta: false,
        },
      },
    }),
  );
  await page.route("**/api/v1/consultas/detalheDaTranscricao*", (rota) =>
    rota.fulfill({
      json: {
        data: {
          title: "Reunião sintética",
          revision: 1,
          startedAt: "2026-01-01T12:00:00Z",
          durationMs: 800000,
          speakers,
        },
      },
    }),
  );
  await page.route("**/api/v1/consultas/trechosDaTranscricao*", (rota) =>
    rota.fulfill({
      json: {
        data: {
          revision: 1,
          items: [
            {
              kind: "fala",
              id: fala,
              speakerId: "s1",
              startMs: 724000,
              endMs: 726000,
              text: "custos lado a lado",
              flags: [],
              part: 0,
              parts: 1,
            },
          ],
          nextOffset: null,
        },
      },
    }),
  );
  await botao(page).click();
  await campo(page).fill("custos lado");
  await expect(opcao(page, /Reunião sintética/)).toContainText("Pessoa sintética · 12:04");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Reunião sintética" })).toBeVisible();
  await expect(page.locator(`#fala-${fala}`)).toBeFocused();
  expect(page.url()).not.toContain("custos");
});
