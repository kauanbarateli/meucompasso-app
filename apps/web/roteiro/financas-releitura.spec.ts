/** Finanças aberta relê ao voltar o foco e na virada do dia. */
import { abrirDestino } from "./abrir-destino.ts";
import { expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "memoria", "Precisa mandar no relógio.");

test("relê no foco e na virada, e o lançamento novo nasce com o dia novo", async ({
  page,
  app,
}) => {
  // Dois minutos antes da meia-noite de 16 para 17 de março, em São Paulo.
  await page.clock.install({ time: new Date("2026-03-17T02:58:00Z") });
  await app.abrir("America/Sao_Paulo");
  await abrirDestino(page, "/financas");
  await expect(page.getByText("Nenhum lançamento neste mês.")).toBeVisible();
  const lidas = () => page.evaluate(() => window.memoria.consultasPorNome.extratoDoMes ?? 0);
  const aoAbrir = await lidas();

  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect.poll(lidas).toBe(aoAbrir + 1);

  await page.clock.fastForward("03:00");
  await expect.poll(lidas).toBe(aoAbrir + 2);

  await page.getByRole("button", { name: "Novo lançamento" }).click();
  const janela = page.getByRole("dialog", { name: "Novo lançamento" });
  await expect(janela.getByLabel("Dia")).toHaveValue("2026-03-17");
});
