import { ENDERECOS } from "../telas/enderecos.ts";
import { abrirDestino } from "./abrir-destino.ts";
import { expect, test } from "./casca.ts";

for (const origem of ["/", ENDERECOS.biblioteca]) {
  test(`a travessia a partir de ${origem} preserva a folha com texto`, async ({ page, app }) => {
    await page.addInitScript(() => {
      let voltas = 0;
      window.addEventListener(
        "popstate",
        () => {
          document.documentElement.dataset.voltasDeProva = String(++voltas);
        },
        true,
      );
    });
    await app.abrir();
    await app.tarefaDeOntem("Tarefa para editar");
    if (origem !== "/") {
      await abrirDestino(page, origem);
      await expect(page).toHaveURL(origem);
    }
    // As três entradas são deste documento, mesmo quando apontam para rotas diferentes.
    await page.reload();
    const enderecoDaOrigem = page.url();
    await page.locator(`nav a[href="${ENDERECOS.tarefas}"]`).first().click();
    await page.getByRole("button", { name: "Tarefa para editar", exact: true }).click();
    const folha = page.getByRole("dialog", { name: "Detalhes da tarefa" });
    const campo = folha.getByLabel("Descrição");
    const continuar = folha.getByRole("button", { name: "Continuar editando" });
    const texto = "Texto por salvar";
    await campo.fill(texto);
    const enderecoDaFolha = page.url();
    const documento = await page.evaluate(() => performance.timeOrigin);
    const pedidosDaOrigem: string[] = [];
    page.on("request", (pedido) => {
      const url = new URL(pedido.url());
      if (url.pathname === origem && url.searchParams.has("_rsc")) pedidosDaOrigem.push(origem);
    });

    for (const voltar of [
      () => history.back(),
      () => history.go(-2),
      () => {
        history.back();
        history.back();
      },
    ]) {
      await page.evaluate(voltar);
      await expect(continuar).toBeFocused();
      await continuar.click();
      await expect(campo).toBeFocused();
      await expect(campo).toHaveValue(texto);
      await expect(page).toHaveURL(enderecoDaFolha);
    }
    const raiz = page.locator("html");
    const voltas = Number(await raiz.getAttribute("data-voltas-de-prova"));
    await page.evaluate(() => history.back());
    await expect(raiz).toHaveAttribute("data-voltas-de-prova", String(voltas + 1));
    await expect(continuar).toBeFocused();
    await page.evaluate(() => history.back());
    await expect(raiz).toHaveAttribute("data-voltas-de-prova", String(voltas + 2));
    await expect(continuar).toBeFocused();
    await continuar.click();
    await expect(campo).toHaveValue(texto);
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(documento);
    expect(pedidosDaOrigem).toEqual([]);

    await page.keyboard.press("Escape");
    await folha.getByRole("button", { name: "Descartar", exact: true }).click();
    await expect(folha).toBeHidden();
    await page.evaluate(() => history.back());
    await expect(page).toHaveURL(enderecoDaOrigem);
  });
}
