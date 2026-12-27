import { createHash, randomBytes, randomUUID } from "node:crypto";
import { prepararBancoDoRoteiro } from "@app/testes/banco-local";
import { auditarPagina } from "../e2e/auditoria.ts";
import { capturasDoMotor, criarConta, entrar, expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "Entrada e saída usam a casca web.");

test("troca no perfil, sai e voltar não mostra dado da conta", async ({ page }) => {
  const pessoa = await criarConta();
  await entrar(page, pessoa);
  await page.goto("/ajustes/perfil");
  await expect(page.getByRole("heading", { name: "Meu perfil" })).toBeVisible();
  const privado = page.getByRole("link", { name: "Clara Sintética — Minha conta" });
  await expect(privado).toBeVisible();
  const atual = page.getByLabel("Senha atual", { exact: true });
  const nova = page.getByLabel("Nova senha", { exact: true });
  await atual.fill(pessoa.senha);
  await nova.fill("trilha sintética com uma senha nova");
  await page.getByRole("button", { name: "Trocar a senha" }).click();
  await expect(page.getByRole("status")).toHaveText(
    "Senha trocada. Os outros aparelhos vão pedir a entrada de novo.",
  );
  await expect(atual).toHaveValue("");
  await expect(nova).toHaveValue("");
  await page.getByRole("button", { name: "Sair", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "Meu perfil" })).toBeHidden();

  await page.goBack();
  await expect(page.getByRole("heading", { name: "Meu perfil" })).toBeHidden();
  await expect(privado).toBeHidden();
  expect(
    await page.evaluate(() =>
      JSON.stringify({
        estado: history.state,
        sessao: { ...sessionStorage },
        local: { ...localStorage },
        endereco: location.href,
      }),
    ),
  ).not.toContain(pessoa.titular);
});

for (const tema of ["light", "dark"] as const) {
  test(`os estados da recuperação e o foco da entrada em ${tema}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
    const pasta = capturasDoMotor("../../test-results/capturas-mc03-02");
    const capturar = async (estado: string) => {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `${pasta}/${estado}-${tema}.png`, fullPage: true });
    };
    const email = `${randomUUID()}@exemplo.invalid`;
    await page.goto("/entrar");
    const campoEmail = page.getByLabel("E-mail", { exact: true });
    const campoSenha = page.getByLabel("Senha", { exact: true });
    await campoEmail.fill(email);
    await campoSenha.fill("senha-sintetica-incorreta");
    await page.getByRole("button", { name: "Mostrar caracteres" }).click();
    await expect(campoSenha).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: "Ocultar caracteres" }).click();
    await expect(campoSenha).toHaveAttribute("type", "password");
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(page.getByRole("alert")).toHaveText("E-mail ou senha incorretos.");
    await expect(campoEmail).toHaveValue(email);
    await expect(campoSenha).toBeFocused();
    await capturar("entrar-erro");
    expect(await auditarPagina(page)).toEqual([]);

    await page.getByRole("link", { name: "Esqueci minha senha" }).click();
    await expect(page.getByRole("heading", { name: "Recuperar senha" })).toBeVisible();
    await expect(page.getByText("A senha do Cofre é outra e não muda aqui.")).toBeVisible();
    await capturar("recuperar-senha");
    await campoEmail.fill(email);
    await page.getByRole("button", { name: "Enviar link" }).click();
    await expect(page.getByRole("status")).toHaveText(
      "Se houver uma conta com este e-mail, o link chega em alguns minutos.",
    );
    await capturar("recuperacao-recebida");

    // A caixa de e-mail é provada no processo da API. O navegador recebe um link da conta
    // sintética, com o mesmo formato e prazo, na base descartável do roteiro.
    const pessoa = await criarConta();
    const token = randomBytes(32).toString("base64url");
    const banco = process.env.BANCO_SERVICO_URL ?? "";
    await prepararBancoDoRoteiro(
      banco,
      'UPDATE identity."user" SET "emailVerified" = true WHERE id = $1',
      [pessoa.titular],
    );
    await prepararBancoDoRoteiro(
      banco,
      "INSERT INTO identity.password_recovery (token_hash, owner_id, expires_at) " +
        "VALUES ($1, $2, now() + interval '1 hour')",
      [createHash("sha256").update(token).digest("base64url"), pessoa.titular],
    );
    const link = `/nova-senha#${token}`;
    await page.goto(link);
    const nova = page.getByLabel("Nova senha", { exact: true });
    await expect(nova).toBeVisible();
    await expect(page).toHaveURL(/\/nova-senha$/);
    expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain(token);
    await capturar("nova-senha");

    const senhaNova = "senha sintética nova para o roteiro";
    await nova.fill(senhaNova);
    await page.getByRole("button", { name: "Salvar nova senha" }).click();
    await expect(page.getByText("Senha trocada. Entre com a nova senha.")).toBeVisible();
    await page.getByRole("link", { name: "Entrar", exact: true }).click();
    await page.goto(link);
    await expect(page.getByRole("heading", { name: "Link inválido" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Pedir outro link" })).toHaveAttribute(
      "href",
      "/recuperar-senha",
    );
    await capturar("link-invalido");

    await entrar(page, { ...pessoa, senha: senhaNova });
    await page.goto("/ajustes/perfil");
    await expect(page.getByRole("heading", { name: "Meu perfil" })).toBeVisible();
    await capturar("meu-perfil");
  });
}
