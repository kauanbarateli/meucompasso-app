// capturas: MC04-05
import { auditarPagina } from "../e2e/auditoria.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";

test("Seu dia com zero, um e três registros nos dois temas", async ({ page, app, casca }) => {
  test.skip(process.env.CAPTURAS !== "1", "Só quando as capturas são pedidas.");
  test.skip(casca !== "memoria", "Os registros sintéticos vivem na porta em memória.");
  test.setTimeout(90_000);
  await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
  for (const tema of ["claro", "grafite"] as const) {
    for (const largura of [1440, 320] as const) {
      await page.setViewportSize({ width: largura, height: 900 });
      await page.emulateMedia({
        reducedMotion: "reduce",
        colorScheme: tema === "grafite" ? "dark" : "light",
      });
      await app.abrir();
      await page.evaluate(
        (modo) => document.documentElement.setAttribute("data-mc-theme", modo),
        tema,
      );
      for (let quantidade = 0; quantidade <= 3; quantidade++) {
        if (quantidade) {
          await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
          const janela = page.getByRole("dialog", { name: "Nova tarefa" });
          await janela
            .getByLabel("O que você precisa fazer?")
            .fill(`Prioridade sintética ${quantidade}`);
          await janela.getByLabel("Prazo").selectOption("hoje");
          await janela.getByRole("button", { name: "Salvar tarefa" }).click();
          await page.getByRole("button", { name: "Voltar ao painel" }).click();
          await expect(
            page
              .locator("section", { has: page.getByRole("heading", { name: "Seu dia" }) })
              .getByRole("listitem"),
          ).toHaveCount(quantidade);
        } else await expect(page.getByRole("heading", { name: "Seu dia" })).toHaveCount(0);
        if (quantidade === 2) continue;
        expect.soft(await auditarPagina(page), `${tema} ${largura} ${quantidade}`).toEqual([]);
        await capturarParaAprovacao(
          page,
          {
            ticket: "MC04-05",
            titulo: "Seu dia",
            tela: "seu-dia",
            estado: `${quantidade}-registros`,
            tema,
            largura,
          },
          { style: "nextjs-portal { display: none; }" },
        );
      }
    }
  }
});
