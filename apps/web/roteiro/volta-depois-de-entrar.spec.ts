/** O app manda a uma tela; sem sessão, o navegador pede a entrada e depois volta a ela. */
import type { Page } from "@playwright/test";
import { type Acesso, criarConta, expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "A entrada é da casca web.");

async function preencher(page: Page, { email, senha }: Acesso) {
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha").fill(senha);
  await page.getByRole("button", { name: "Entrar" }).click();
}
const titulo = (page: Page, name: string) => page.getByRole("heading", { name, exact: true });

/** Os endereços que o app abre, o nome que a entrada leva e onde a pessoa chega. */
const PEDIDOS = [
  ["/ajustes/conexoes?conectar=chave", "chave", /\/ajustes\/conexoes(\?|$)/, "Contas e conexões"],
  ["/ajustes/conexoes", "conexoes", /\/ajustes\/conexoes$/, "Contas e conexões"],
  ["/drive", "drive", /\/drive$/, "Drive"],
  ["/agenda", "agenda", /\/agenda$/, "Agenda"],
  ["/ajustes/perfil", "perfil", /\/ajustes\/perfil$/, "Meu perfil"],
] as const;

for (const [pedido, nome, chegada, tela] of PEDIDOS) {
  test(`sem sessão em ${pedido}: entra e volta para lá`, async ({ page }) => {
    const pessoa = await criarConta();
    await page.goto(pedido);
    await expect(page).toHaveURL(new RegExp(`/entrar\\?volta=${nome}$`));

    await preencher(page, pessoa);

    await expect(page).toHaveURL(chegada);
    await expect(titulo(page, tela)).toBeVisible();
    // O nome anda só no endereço: nada dele fica guardado no navegador.
    const guardado = () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]);
    expect(await page.evaluate(guardado)).not.toContain("volta");
  });
}

test("nome fora da lista, ou um endereço no lugar do nome, cai no Painel", async ({ page }) => {
  const pessoa = await criarConta();
  for (const pedida of ["outro", "%2F%2Fexemplo.invalid", "https%3A%2F%2Fexemplo.invalid"]) {
    await page.context().clearCookies();
    await page.goto(`/entrar?volta=${pedida}`);
    await preencher(page, pessoa);
    await expect(titulo(page, "Tarefas de hoje")).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/");
    expect(new URL(page.url()).hostname).not.toBe("exemplo.invalid");
  }
});

test("com texto novo a aceitar no meio, a volta continua valendo", async ({ page }) => {
  const pessoa = await criarConta(undefined, { semAceite: true });
  await page.goto("/agenda");
  await preencher(page, pessoa);
  await expect(page).toHaveURL(/\/aceite\?volta=agenda$/);

  // Sem marcar, a tela volta com o aviso e não esquece o destino.
  await page.getByRole("button", { name: "Aceitar e continuar" }).click();
  await expect(page).toHaveURL(/\/aceite\?erro=marque&volta=agenda$/);
  await page.getByRole("checkbox", { name: "Li e aceito." }).check();
  await page.getByRole("button", { name: "Aceitar e continuar" }).click();

  await expect(page).toHaveURL(/\/agenda$/);
  await expect(titulo(page, "Agenda")).toBeVisible();
});
