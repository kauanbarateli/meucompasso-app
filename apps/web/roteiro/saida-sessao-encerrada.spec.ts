import { ENDERECOS } from "../telas/enderecos.ts";
import { criarConta, entrar, expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "A sessão é da casca web.");

for (const tela of ["Ajustes", "aceite"] as const) {
  test(`sair em ${tela} com sessão já encerrada limpa e vai à entrada`, async ({
    page,
    baseURL,
  }) => {
    const pessoa = await criarConta(undefined, { semAceite: tela === "aceite" });
    if (tela === "Ajustes") {
      await entrar(page, pessoa);
      await page.goto(ENDERECOS.ajustes);
      await expect(page.locator("html[data-vigia]")).toBeAttached();
      await expect(page.getByText(pessoa.email)).toBeVisible();
    } else {
      await page.goto("/entrar");
      await page.getByLabel("E-mail").fill(pessoa.email);
      await page.getByLabel("Senha").fill(pessoa.senha);
      await page.getByRole("button", { name: "Entrar" }).click();
      await expect(page).toHaveURL(/\/aceite$/);
    }
    const encerrada = await page.request.post("/api/sair", {
      headers: { origin: baseURL as string },
      form: { conta: pessoa.titular },
    });
    expect(encerrada.ok()).toBe(true);
    await page.evaluate(() => {
      sessionStorage.setItem("tarefas.envio", '{"tarefa":"sintetica"}');
      localStorage.setItem("rascunhos", "resto sintético");
      localStorage.setItem("rascunhos-geracao", "geracao-sintetica");
      localStorage.setItem("rascunhos-autorizados", "sim");
    });
    const resposta = page.waitForResponse((r) => r.url().endsWith("/api/sair"));
    await page.getByRole("button", { name: "Sair", exact: true }).click();
    expect((await resposta).status()).toBe(401);
    await expect(page).toHaveURL(/\/entrar$/);
    expect(await page.evaluate(() => sessionStorage.getItem("tarefas.envio"))).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem("rascunhos"))).toBeNull();
    await expect(page.getByText(pessoa.email)).toHaveCount(0);
  });
}
