import { expect, test } from "./casca.ts";

test("a preferência por e-mail começa desligada e não desliga a central", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A gravação usa a API real da casca web.");
  await app.abrir();
  await page.goto("/ajustes/avisos");
  const central = page.getByRole("checkbox", { name: "Avisos de contas a pagar" });
  const email = page.getByRole("checkbox", { name: "Receber avisos de contas a pagar por e-mail" });
  await expect(central).toBeChecked();
  await expect(email).not.toBeChecked();
  await email.check();
  await expect(email).toBeChecked();
  await page.reload();
  await expect(email).toBeChecked();
  await expect(central).toBeChecked();
  await email.uncheck();
  await expect(email).not.toBeChecked();
  await expect(central).toBeChecked();
});
