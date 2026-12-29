import { expect, test } from "./casca.ts";

test("rev A2 quem escreveu o endereço da Agenda por último", async ({ page, app }, info) => {
  await page.addInitScript(() => {
    const escritas: string[] = [];
    Object.assign(window, { escritas });
    for (const nome of ["pushState", "replaceState"] as const) {
      const original = history[nome].bind(history);
      history[nome] = (estado, titulo, url) => {
        const quem = (new Error().stack ?? "").includes("escreverEndereco") ? "agenda" : "outro";
        const destino = url ? new URL(String(url), location.href) : null;
        escritas.push(
          `${Math.round(performance.now())} ${nome} ${destino ? destino.pathname + destino.search : "-"} na=${Boolean(estado?.__NA)} ${quem}`,
        );
        original(estado, titulo, url);
      };
    }
  });
  await app.abrir("America/Sao_Paulo");
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await expect(page.getByRole("region", { name: "Grade semanal" })).toBeVisible();
  await page.waitForTimeout(700);
  const { real, escritas } = await page.evaluate(() => ({
    real: location.search,
    escritas: (window as unknown as { escritas: string[] }).escritas.slice(-6),
  }));
  expect(real, `rev ${info.repeatEachIndex} ${JSON.stringify(escritas)}`).toMatch(/^\?semana=/);
});
