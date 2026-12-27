/**
 * Quem só abre a página, sem clicar em nada, ganha outro prazo de sessão. O prazo de trinta
 * dias em si está no teste de banco: aqui se confere que o navegador recebe o cookie novo.
 */
import { criarBanco } from "@app/servidor/banco";
import { exigirBancoLocal } from "@app/testes/banco-local";
import { ENDERECOS } from "../telas/enderecos.ts";
import { criarConta, entrar, expect, test } from "./casca.ts";

const DIA = 60 * 60 * 24;

test.skip(({ casca }) => casca !== "next", "Precisa do serviço.");

test("abrir o Painel dois dias depois renova o cookie", async ({ page, context }) => {
  const acesso = await criarConta();
  await page.route("**/api/v1/**", async (rota) => {
    const resposta = await rota.fetch();
    await rota.fulfill({ response: resposta });
  });
  await entrar(page, acesso);
  await page.goto("about:blank");
  // O navegador pode cancelar o pedido quando sai da página, mas o servidor ainda pode
  // estar renovando a sessão. Espere o envio interceptado terminar antes de adiantar o relógio.
  await page.unrouteAll({ behavior: "wait" });
  const daSessao = async () => {
    const cookie = (await context.cookies()).find((c) => c.name.endsWith("session_token"));
    if (!cookie) throw new Error("Sem cookie de sessão.");
    return cookie;
  };

  // Dois dias passaram: a sessão e o cookie têm 28 dias pela frente, e não 30.
  const endereco = process.env.BANCO_SERVICO_URL ?? "";
  exigirBancoLocal(endereco);
  const banco = criarBanco({ connectionString: endereco });
  try {
    await banco.conexoes.query(
      `UPDATE identity."session" SET "expiresAt" = now() + interval '28 days' WHERE "userId" = $1`,
      [acesso.titular],
    );
  } finally {
    await banco.fechar();
  }
  await context.addCookies([{ ...(await daSessao()), expires: Date.now() / 1000 + 28 * DIA }]);

  await page.goto(ENDERECOS.painel);
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();

  const limite = Date.now() / 1000 + 29 * DIA;
  await expect
    .poll(async () => (await daSessao()).expires, { timeout: 10_000 })
    .toBeGreaterThan(limite);
});
