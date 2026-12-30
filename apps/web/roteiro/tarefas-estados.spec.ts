import { ENDERECOS } from "../telas/enderecos.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";

test.beforeEach(async ({ page }) => {
  if (process.env.CAPTURAS === "1") await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
});

const consulta = "**/api/v1/consultas/listaDeTarefas**";

for (const [tema, cor] of [
  ["claro", "light"],
  ["grafite", "dark"],
] as const) {
  for (const width of [1440, 768, 320]) {
    test(`estados sem quadro · ${tema} · ${width}`, async ({
      page,
      context,
      app,
      casca,
      browserName,
    }) => {
      test.skip(
        process.env.CAPTURAS !== "1" || casca !== "next" || browserName !== "chromium",
        "Capturas da casca web para aprovação visual.",
      );
      await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
      test.setTimeout(30_000);
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: cor, reducedMotion: "reduce" });
      const capturar = (estado: string) =>
        capturarParaAprovacao(page, {
          ticket: "MC06-01",
          titulo: "Estados das tarefas",
          tela: "tarefas",
          estado,
          tema,
          largura: width,
        });
      const abrirLista = () => page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
      const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });

      await app.abrir();
      let negar = () => {};
      const negada = new Promise<void>((resolver) => {
        negar = resolver;
      });
      await page.route(
        consulta,
        async (rota) => {
          await negada;
          await rota.fulfill({
            status: 503,
            json: {
              error: { code: "indisponivel", message: "Não foi possível carregar as tarefas." },
            },
          });
        },
        { times: 1 },
      );
      await abrirLista();
      await expect(
        page.getByRole("status").filter({ hasText: "Carregando tarefas…" }),
      ).toBeAttached();
      await capturar("lista-carregando");
      negar();
      await expect(page.locator(".tarefas-lista").getByRole("alert")).toContainText(
        "Não foi possível carregar as tarefas.",
      );
      await capturar("lista-erro");
      await page.getByRole("button", { name: "Tentar de novo" }).click();
      await expect(page.getByText("Nenhuma tarefa nesta lista.")).toBeVisible();
      await capturar("lista-vazia");

      await app.tarefaDeOntem("Conferir referências de marca");
      await page.reload();
      await page
        .getByRole("button", { name: "Conferir referências de marca", exact: true })
        .click();
      await expect(detalhe.getByLabel("Título", { exact: true })).toHaveValue(
        "Conferir referências de marca",
      );
      const outra = await context.newPage();
      await outra.goto(page.url());
      const remoto = outra.getByRole("dialog", { name: "Detalhes da tarefa" });
      await remoto.getByLabel("Título", { exact: true }).fill("Revisar referências de marca");
      await remoto.getByRole("button", { name: "Salvar", exact: true }).click();
      await expect(remoto).toBeHidden();
      await outra.close();

      await detalhe.getByLabel("Título", { exact: true }).fill("Separar referências de marca");
      await detalhe.getByRole("button", { name: "Salvar", exact: true }).click();
      await expect(detalhe.getByText("Agora: Revisar referências de marca")).toBeVisible();
      await expect(
        detalhe.getByRole("radio", { name: "Manter meu valor: Separar referências de marca" }),
      ).toBeVisible();
      await capturar("detalhe-conflito");
      await detalhe
        .getByRole("radio", { name: "Manter meu valor: Separar referências de marca" })
        .check();
      await detalhe.getByRole("button", { name: "Confirmar e salvar" }).click();
      await expect(detalhe).toBeHidden();

      await page.getByRole("button", { name: "Separar referências de marca", exact: true }).click();
      await detalhe.getByRole("button", { name: "Excluir tarefa", exact: true }).click();
      await expect(detalhe.getByRole("heading", { name: "Excluir tarefa?" })).toBeVisible();
      await capturar("exclusao-confirmacao");
      await detalhe.getByRole("button", { name: "Confirmar exclusão" }).click();
      await expect(detalhe).toBeHidden();
      await expect(page.getByRole("button", { name: "Desfazer" })).toBeVisible();
      await capturar("exclusao-desfazer");
      // Em telas estreitas, o período e as duas visões ficam à vista. Situação está em Filtros.
      const filtros = page.getByRole("button", { name: /^Filtros,/ });
      if (await filtros.isVisible()) await filtros.click();
      await page.getByLabel("Situação", { exact: true }).selectOption("deleted");
      if (await filtros.isVisible()) await page.keyboard.press("Escape");
      await expect(page.getByRole("button", { name: "Restaurar" })).toBeVisible();
      await capturar("lista-excluidas");
      await page.getByRole("button", { name: "Restaurar" }).click();

      await page.locator(`nav a[href="${ENDERECOS.painel}"]`).first().click();
      const bloco = page.locator("section", {
        has: page.getByRole("heading", { name: "Tarefas de hoje" }),
      });
      await expect(bloco.getByText("Separar referências de marca")).toBeVisible();
      await capturar("painel-tarefas");
    });
  }
}
