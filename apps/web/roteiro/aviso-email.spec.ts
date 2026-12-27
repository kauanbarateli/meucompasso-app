import { expect, test } from "./casca.ts";

test("a preferência por e-mail começa desligada e não desliga a central", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A gravação usa a API real da casca web.");
  await app.abrir();
  await page.goto("/ajustes/avisos");
  const central = page.getByRole("checkbox", { name: "Avisos de contas a pagar", exact: true });
  const email = page.getByRole("checkbox", { name: "Receber avisos de contas a pagar por e-mail" });
  await expect(central).toBeChecked();
  await expect(email).not.toBeChecked();
  await expect(page.getByText("Confirme seu e-mail para receber avisos por ele.")).toBeVisible();
  await email.check();
  await expect(email).toBeChecked();
  await page.reload();
  await expect(email).toBeChecked();
  await expect(central).toBeChecked();
  await email.uncheck();
  await expect(email).not.toBeChecked();
  await expect(central).toBeChecked();
});

test("sem correio configurado a opção de e-mail não aparece", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A leitura usa a API real da casca web.");
  await app.abrir();
  await page.route("**/api/v1/consultas/preferenciasDeAvisos**", async (rota) => {
    const resposta = await rota.fetch();
    const corpo = await resposta.json();
    corpo.data.emailDisponivel = false;
    await rota.fulfill({ response: resposta, json: corpo });
  });
  await page.goto("/ajustes/avisos");
  await expect(
    page.getByRole("checkbox", { name: "Avisos de contas a pagar", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "Receber avisos de contas a pagar por e-mail" }),
  ).toHaveCount(0);
});
