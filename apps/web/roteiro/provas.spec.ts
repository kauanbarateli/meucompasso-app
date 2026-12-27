/**
 * Grava as capturas das telas, nos dois temas, e o vídeo do percurso. Só roda quando
 * PROVAS diz a pasta de destino; o resto do roteiro não depende dele.
 */
import type { Page } from "@playwright/test";
import { expect, test } from "./casca.ts";

const PASTA = process.env.PROVAS ?? "";
const TITULO = "Enviar a proposta para a Ana";

test.skip(!PASTA, "Só com PROVAS.");
test.use({ video: { mode: "on", size: { width: 1440, height: 900 } } });

async function captura(page: Page, nome: string) {
  for (const [esquema, tema] of [
    ["light", "claro"],
    ["dark", "grafite"],
  ] as const) {
    await page.emulateMedia({ colorScheme: esquema, reducedMotion: "reduce" });
    await page.screenshot({ path: `${PASTA}/${nome}-${tema}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

test("o percurso, do acesso à tarefa concluída", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "O percurso começa na entrada, que é da casca web.");
  await page.goto("/entrar");
  await captura(page, "entrada");

  await app.abrir();
  const bloco = page.locator("section", {
    has: page.getByRole("heading", { name: "Tarefas de hoje" }),
  });
  await expect(bloco).toContainText("Nenhuma tarefa para hoje.");
  await captura(page, "painel-vazio");

  await app.tarefaDeOntem("Pagar o condomínio");
  await page.reload();
  await page.getByRole("button", { name: "Adicionar tarefa" }).click();
  const janela = page.getByRole("dialog", { name: "Nova tarefa" });
  await janela.getByLabel("O que você precisa fazer?").fill(TITULO);
  await captura(page, "janela");

  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(page.getByRole("dialog", { name: "Tarefa salva" })).toBeVisible();
  await captura(page, "confirmacao");
  await page.getByRole("button", { name: "Voltar ao painel" }).click();
  await expect(bloco.getByRole("listitem")).toHaveCount(2);
  await captura(page, "painel-com-tarefas");

  await app.enviando(() => bloco.getByRole("checkbox", { name: TITULO }).click());
  await page.reload();
  await expect(bloco.getByRole("checkbox", { name: TITULO })).toBeChecked();
  await captura(page, "painel-com-concluida");

  const video = page.video();
  await page.close();
  await video?.saveAs(`${PASTA}/percurso.webm`);
});

test("a janela em cada prazo, com a data do quadro", async ({ page, app }, execucao) => {
  // No Next o relógio das telas é o do serviço, que não se fixa: a data do quadro pede a
  // casca em memória, com os mesmos componentes e folhas de estilo.
  test.skip(execucao.project.name !== "memoria", "A data do quadro pede o relógio do roteiro.");
  // O quadro é de terça, 16 de março de 2027; meio-dia na conta, para o dia não virar.
  await page.clock.setFixedTime(new Date("2027-03-16T15:00:00Z"));
  await app.abrir("America/Sao_Paulo");
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const janela = page.getByRole("dialog", { name: "Nova tarefa" });
  const titulo = janela.getByLabel("O que você precisa fazer?");
  const prazo = janela.getByLabel("Prazo");
  await titulo.fill(TITULO);

  await prazo.selectOption("amanha");
  await expect(prazo.locator("option:checked")).toHaveText("Amanhã, 17 de março");
  await captura(page, "janela-amanha");

  await prazo.selectOption("sem_data");
  await captura(page, "janela-sem-data");

  await prazo.selectOption("hoje");
  // Pelo teclado, que é como o foco aparece desenhado.
  await titulo.focus();
  await page.keyboard.press("Tab");
  await expect(prazo).toBeFocused();
  await captura(page, "janela-foco-prazo");
});
