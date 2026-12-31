/**
 * O retorno que o navegador não deixaria chegar é recusado antes do aceite. Fica em arquivo
 * próprio também para prender que dois arquivos dividem o mesmo serviço.
 */
import { expect, test } from "./apoio.ts";

test("loopback IPv6 é recusado na tela, antes de gravar o aceite", async ({ page, servico }) => {
  const tela = await servico.chegarAoAceite(page, "ipv6");
  expect(tela.status()).toBe(400);
  await expect(page.getByRole("button", { name: "Aceitar" })).toHaveCount(0);
  expect(await servico.aprovacoes("ipv6")).toBe(0);
  expect(servico.recebidos).toEqual([]);
});
