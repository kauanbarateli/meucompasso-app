/**
 * O que os cenários de tarefas da web provam com a sessão da web, provado aqui com a cobertura
 * do Mac: a ponte recusa a sessão, e a tela fica coberta.
 */
import { expect, test } from "@playwright/test";

test("a resposta que chega com a tela coberta não faz o texto novo se perder", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => window.memoria.tarefaDeOntem("Título inicial"));
  await page.locator('nav a[href="/tarefas"]').first().click();
  await page.getByRole("button", { name: "Título inicial", exact: true }).click();
  const folha = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  await folha.getByLabel("Título", { exact: true }).fill("Título salvo");

  await page.evaluate(() => {
    window.memoria.segurar = true;
  });
  await folha.getByRole("button", { name: "Salvar", exact: true }).click();
  // Só se cobre depois de o envio ter passado pela ponte e estar preso no "serviço".
  await expect.poll(() => page.evaluate(() => window.memoria.segurar)).toBe(false);
  const aviso = page.getByText("A sessão acabou. Entre de novo para continuar.");
  await page.evaluate(() => {
    window.ponteSimulada.semSessao = true;
    window.dispatchEvent(new Event("focus"));
  });
  await expect(aviso).toBeVisible();
  await page.evaluate(() => window.memoria.soltar());
  await page.evaluate(() => {
    window.ponteSimulada.semSessao = false;
    window.dispatchEvent(new Event("focus"));
  });
  await expect(aviso).toHaveCount(0);

  await expect(folha.getByLabel("Título", { exact: true })).toHaveValue("Título salvo");
  const descricao = folha.getByLabel("Descrição");
  await descricao.fill("Texto novo por salvar");
  await page.goBack();
  await expect(folha.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await folha.getByRole("button", { name: "Continuar editando" }).click();
  await expect(descricao).toHaveValue("Texto novo por salvar");
});

test("salvar detalhe sem resposta preserva o rascunho sem dizer que a tarefa mudou", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(() => window.memoria.tarefaDeOntem("Tarefa com versão anterior na cópia"));
  await page.locator('nav a[href="/tarefas"]').first().click();
  await page
    .getByRole("button", { name: "Tarefa com versão anterior na cópia", exact: true })
    .click();
  const folha = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  const descricao = folha.getByLabel("Descrição");
  await descricao.fill("Rascunho que continua no formulário");

  await page.evaluate(() => {
    const id = new URL(location.href).searchParams.get("tarefa");
    const app = window as unknown as {
      webkit: {
        messageHandlers: {
          ponte: {
            postMessage(pedido: { type: string; action?: string }): Promise<unknown>;
          };
        };
      };
    };
    const ponte = app.webkit.messageHandlers.ponte;
    const enviar = ponte.postMessage.bind(ponte);
    ponte.postMessage = async (pedido) => {
      const resposta = await enviar(pedido);
      if (pedido.type !== "copia" || pedido.action !== "ler") return resposta;
      const copia = resposta as { data: { tarefas: Record<string, unknown>[] } };
      copia.data.tarefas = copia.data.tarefas.map((tarefa) => ({ ...tarefa, id, version: 2 }));
      return copia;
    };
    // A rede cai no envio, e não antes: uma leitura que o lote ainda segura sairia já sem rede,
    // e a tela fecharia o "Salvar" antes do clique.
    document.addEventListener(
      "submit",
      () => {
        window.ponteSimulada.semInternet = true;
      },
      { capture: true, once: true },
    );
  });
  await folha.getByRole("button", { name: "Salvar", exact: true }).click();

  await expect(folha.getByText("Sem resposta. Confira a conexão e tente de novo.")).toBeVisible();
  await expect(folha.getByRole("heading", { name: "A tarefa mudou em outro lugar" })).toHaveCount(
    0,
  );
  await expect(descricao).toHaveValue("Rascunho que continua no formulário");
});
