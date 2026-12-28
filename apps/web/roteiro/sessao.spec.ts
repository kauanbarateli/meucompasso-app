/** A navegação no Painel registra o uso antes de responder, inclusive se a aba fechar. */
import { criarBanco } from "@app/servidor/banco";
import { exigirBancoLocal } from "@app/testes/banco-local";
import { ENDERECOS } from "../telas/enderecos.ts";
import { criarConta, entrar, expect, test } from "./casca.ts";

const DIA = 60 * 60 * 24;

test.skip(({ casca }) => casca !== "next", "Precisa do serviço.");

test("abrir o Painel dois dias depois renova a sessão no banco ao navegar", async ({
  page,
  context,
}) => {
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
  const anterior = await daSessao();
  expect(anterior.expires).toBeGreaterThan(Date.now() / 1000 + 399 * DIA);
  await page.route("**/api/**", (rota) => rota.abort());

  const endereco = process.env.BANCO_SERVICO_URL ?? "";
  exigirBancoLocal(endereco);
  const banco = criarBanco({ connectionString: endereco });
  try {
    await banco.conexoes.query(
      `UPDATE identity."session" SET "expiresAt" = now() + interval '28 days',
        "updatedAt" = now() - interval '2 days' WHERE "userId" = $1`,
      [acesso.titular],
    );

    const resposta = await page.goto(ENDERECOS.painel, { waitUntil: "commit" });
    expect(resposta?.status()).toBe(200);
    await page.close();

    const {
      rows: [sessao],
    } = await banco.conexoes.query<{ renovadas: number }>(
      `SELECT count(*)::int AS renovadas FROM identity."session"
        WHERE "userId" = $1 AND "expiresAt" > now() + interval '29 days'`,
      [acesso.titular],
    );
    expect(sessao?.renovadas).toBe(1);
    const atual = await daSessao();
    expect(atual.expires).toBe(anterior.expires);
    expect(atual.value === anterior.value).toBe(true);
  } finally {
    await banco.fechar();
  }
});
