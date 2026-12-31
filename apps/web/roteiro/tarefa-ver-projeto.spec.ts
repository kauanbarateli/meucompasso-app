/** O botão abre o projeto depois que a folha da tarefa sai do histórico. */
import type { Page } from "@playwright/test";
import { type Casca, expect, test } from "./casca.ts";

const PROJETO = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0c01";
const NOME = "Projeto sintético";
const TITULO = "Tarefa sintética vinculada";
const projeto = {
  id: PROJETO,
  version: 1,
  nome: NOME,
  arquivado: false,
  capa_id: null,
  capa_pendente_id: null,
  folhas: [],
  progresso: { concluidas: 1, contam: 1, canceladas: 0, porcentagem: 100 },
  proxima: null,
  inicio: "2026-03-16",
};
const detalheDoProjeto = { hoje: "2026-03-16", projeto, tarefas: [], semProjeto: [] };
const vinculo = { version: 1, projeto: PROJETO, projetos: [{ id: PROJETO, nome: NOME }] };

async function preparar(
  page: Page,
  app: Casca,
  casca: "next" | "memoria",
  estado: "ligado" | "ausente" | "sem_permissao" = "ligado",
  desativarProjetos = false,
) {
  if (casca === "next") {
    await page.route("**/api/v1/consultas/projetoDaTarefa*", (rota) =>
      estado === "sem_permissao"
        ? rota.fulfill({
            status: 403,
            json: { error: { code: "sem_permissao", message: "Sem permissão." } },
          })
        : rota.fulfill({
            json: {
              data: estado === "ausente" ? { ...vinculo, projeto: null, projetos: [] } : vinculo,
            },
          }),
    );
    await page.route("**/api/v1/consultas/detalheDoProjeto*", (rota) =>
      rota.fulfill({ json: { data: detalheDoProjeto } }),
    );
  }
  await app.abrir();
  if (desativarProjetos) {
    const resposta = await page.request.get("/api/v1/consultas/escolhasDeModulos", {
      headers: app.cabecalhos(),
    });
    expect(resposta.ok()).toBe(true);
    const corpo = await resposta.json();
    for (const area of corpo.data.modulos) if (area.modulo === "projetos") area.desativado = true;
    await page.route("**/api/v1/consultas/escolhasDeModulos*", (rota) =>
      rota.fulfill({ json: corpo }),
    );
  }
  if (casca === "memoria") {
    await page.evaluate(
      ({ projetoLido, vinculoLido, estadoDaProva }) => {
        window.memoria.projetoDeProva = projetoLido;
        window.memoria.vinculoDeProjetoDeProva =
          estadoDaProva === "ausente"
            ? { ...vinculoLido, projeto: null, projetos: [] }
            : vinculoLido;
        if (estadoDaProva === "sem_permissao")
          window.memoria.falhaDoProjetoDaTarefa = "sem_permissao";
        else delete window.memoria.falhaDoProjetoDaTarefa;
      },
      { projetoLido: detalheDoProjeto, vinculoLido: vinculo, estadoDaProva: estado },
    );
  }
  await app.tarefaDeOntem(TITULO);
  // A navegação da casca preserva os dados sintéticos mantidos em memória.
  await page.locator('a[href="/tarefas"]').first().click();
  await page.getByRole("button", { name: TITULO, exact: true }).click();
  const tarefa = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  await expect(tarefa).toBeVisible();
  return tarefa;
}

test("tarefa concluída abre o projeto vinculado nas duas cascas", async ({ page, app, casca }) => {
  const tarefa = await preparar(page, app, casca);
  await expect(tarefa.getByRole("button", { name: "Ver projeto" })).toHaveCount(0);
  await tarefa.getByRole("button", { name: "Concluir", exact: true }).click();
  await expect(tarefa.getByRole("button", { name: "Reabrir", exact: true })).toBeVisible();
  const ver = tarefa.locator("footer").getByRole("button", { name: "Ver projeto", exact: true });
  await expect(ver).toBeVisible();
  await ver.click();
  await expect(tarefa).toHaveCount(0);
  await expect(page.getByRole("heading", { name: NOME, exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/projetos\\?projeto=${PROJETO}`));
});

for (const estado of ["ausente", "sem_permissao"] as const) {
  test(`sem projeto acessível (${estado}) não mostra botão nem erro`, async ({
    page,
    app,
    casca,
  }) => {
    const tarefa = await preparar(page, app, casca, estado);
    const antes =
      casca === "memoria"
        ? await page.evaluate(() => window.memoria.consultasPorNome.projetoDaTarefa ?? 0)
        : 0;
    const leitura =
      casca === "next"
        ? page.waitForResponse((resposta) => resposta.url().includes("/consultas/projetoDaTarefa"))
        : null;
    await tarefa.getByRole("button", { name: "Concluir", exact: true }).click();
    await expect(tarefa.getByRole("button", { name: "Reabrir", exact: true })).toBeVisible();
    if (leitura) await leitura;
    else
      await expect
        .poll(() => page.evaluate(() => window.memoria.consultasPorNome.projetoDaTarefa ?? 0))
        .toBeGreaterThan(antes);
    await expect(tarefa.getByRole("button", { name: "Ver projeto" })).toHaveCount(0);
    await expect(tarefa.getByText("Não foi possível ler o projeto.")).toHaveCount(0);
  });
}

test("com Projetos desativado não oferece o botão", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "a escolha de módulos é simulada na resposta do serviço web");
  const tarefa = await preparar(page, app, casca, "ligado", true);
  await tarefa.getByRole("button", { name: "Concluir", exact: true }).click();
  await expect(tarefa.getByRole("button", { name: "Reabrir", exact: true })).toBeVisible();
  await expect(tarefa.getByRole("button", { name: "Ver projeto" })).toHaveCount(0);
  await expect(tarefa.getByText("Não foi possível ler o projeto.")).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("o projeto respeita o rascunho antes de sair da tarefa", async ({ page, app, casca }) => {
  const tarefa = await preparar(page, app, casca);
  await tarefa.getByRole("button", { name: "Concluir", exact: true }).click();
  const ver = tarefa.getByRole("button", { name: "Ver projeto", exact: true });
  await expect(ver).toBeVisible();
  await tarefa.getByLabel("Descrição", { exact: true }).fill("Texto ainda não salvo");
  await ver.click();
  await expect(tarefa.getByText("Descartar alterações?")).toBeVisible();
  await tarefa.getByRole("button", { name: "Continuar editando", exact: true }).click();
  await expect(tarefa.getByLabel("Descrição", { exact: true })).toHaveValue(
    "Texto ainda não salvo",
  );
  await ver.click();
  await tarefa.getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(tarefa).toHaveCount(0);
  await expect(page.getByRole("heading", { name: NOME, exact: true })).toBeVisible();
});

test("ligar o projeto depois de concluir atualiza o botão", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A porta em memória não grava projetos.");
  await app.abrir();
  await app.tarefaDeOntem(TITULO);
  await page.getByRole("link", { name: "Projetos", exact: true }).click();
  await page.getByRole("button", { name: "Novo projeto", exact: true }).click();
  const novo = page.getByRole("dialog", { name: "Novo projeto" });
  await novo.getByLabel("Nome do projeto", { exact: true }).fill(NOME);
  await novo.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(page.getByRole("heading", { name: NOME, exact: true })).toBeVisible();
  await page.goto("/tarefas");
  await page.getByRole("button", { name: TITULO, exact: true }).click();
  const tarefa = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  await tarefa.getByRole("button", { name: "Concluir", exact: true }).click();
  const escolha = tarefa.getByLabel("Projeto", { exact: true });
  await expect(escolha).toBeVisible();
  await escolha.selectOption({ label: NOME });
  const ver = tarefa.getByRole("button", { name: "Ver projeto", exact: true });
  await expect(ver).toBeVisible();
  await ver.click();
  await expect(tarefa).toHaveCount(0);
  await expect(page.getByRole("heading", { name: NOME, exact: true })).toBeVisible();
});
