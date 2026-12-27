import { instante } from "@app/base/tempo";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Ambiente } from "../../testes/ambiente.ts";
import { abrirAnotacoes } from "./apoio.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
});
afterAll(() => ambiente?.fechar());

it("o link só confirma o titular certo e repetir confirma novamente", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const agora = ambiente.relogio.agora();
  const link = await ambiente.identidade.confirmacaoDeEmail.emitir(a.titular, agora);
  expect(link).not.toBeNull();
  if (!link) throw new Error("Falta o link sintético.");
  expect(
    await ambiente.identidade.confirmacaoDeEmail.confirmar(b.titular, { token: link.token }, agora),
  ).toBe(false);
  const respostas = await Promise.all([
    ambiente.identidade.confirmacaoDeEmail.confirmar(a.titular, { token: link.token }, agora),
    ambiente.identidade.confirmacaoDeEmail.confirmar(a.titular, { token: link.token }, agora),
  ]);
  expect(respostas).toEqual([true, true]);
  expect(
    (
      await ambiente.comoAdmin<{ verificado: boolean }>(
        'SELECT "emailVerified" AS verificado FROM identity."user" WHERE id = $1',
        [b.titular],
      )
    )[0]?.verificado,
  ).toBe(false);
});

it("o código limita cinco erros e o link vence em uma hora", async () => {
  const a = await ambiente.pessoa();
  const agora = ambiente.relogio.agora();
  const link = await ambiente.identidade.confirmacaoDeEmail.emitir(a.titular, agora);
  if (!link) throw new Error("Falta o link sintético.");
  const errado = link.codigo === "000000" ? "000001" : "000000";
  for (let i = 0; i < 5; i++)
    expect(
      await ambiente.identidade.confirmacaoDeEmail.confirmar(a.titular, { codigo: errado }, agora),
    ).toBe(false);
  expect(
    await ambiente.identidade.confirmacaoDeEmail.confirmar(
      a.titular,
      { codigo: link.codigo },
      agora,
    ),
  ).toBe(false);
  const depois = instante(
    new Date(Math.max(Date.parse(agora), Date.now()) + 3_600_001).toISOString(),
  );
  expect(
    await ambiente.identidade.confirmacaoDeEmail.confirmar(
      a.titular,
      { token: link.token },
      depois,
    ),
  ).toBe(false);
});

it("reenvio aceita três pedidos por endereço e recusa o quarto", async () => {
  const a = await ambiente.pessoa();
  const agora = ambiente.relogio.agora();
  for (let i = 0; i < 3; i++)
    expect(await ambiente.identidade.confirmacaoDeEmail.emitir(a.titular, agora)).not.toBeNull();
  expect(await ambiente.identidade.confirmacaoDeEmail.emitir(a.titular, agora)).toBeNull();
});
