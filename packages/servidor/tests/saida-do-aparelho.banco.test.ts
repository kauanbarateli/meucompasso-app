/** Sair pelo aplicativo encerra o aparelho de quem pede, e nenhum outro (ADR 0074). */
import { afterAll, beforeAll, expect, it } from "vitest";
import { type Ambiente, ORIGEM } from "../../testes/ambiente.ts";
import { instalacaoNova, mac } from "./aparelhos-apoio.ts";
import { abrirAnotacoes } from "./apoio.ts";

let ambiente: Ambiente;
let app: ReturnType<typeof mac>;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
  app = mac(ambiente);
});
afterAll(() => ambiente?.fechar());

const encerrar = async (cabecalhos: Record<string, string>, method = "POST") =>
  (
    await ambiente.identidade.tratarAutorizacao(
      new Request(`${ORIGEM}/oauth/aparelho/encerrar`, { method, headers: cabecalhos }),
      ambiente.relogio.agora(),
    )
  ).status;
const com = (acesso: string) => ({ authorization: `Bearer ${acesso}` });

it("encerra só o aparelho de quem pede", async () => {
  const pessoa = await ambiente.pessoa();
  const [este, outro] = [await app.entrar(pessoa), await app.entrar(pessoa)];

  expect(await encerrar(com(este.acesso))).toBe(204);

  expect(await app.consultar(este.acesso)).toBe(401);
  expect(await app.renovar(este.renovacao)).toMatchObject({ status: 400 });
  expect(await app.consultar(outro.acesso)).toBe(200);
  expect(await encerrar(com(este.acesso))).toBe(401);
});

it("sem acesso válido, com cookie ou por outro método, nada muda", async () => {
  const pessoa = await ambiente.pessoa();
  const este = await app.entrar(pessoa);

  expect(await encerrar({})).toBe(401);
  expect(await encerrar(com("inventado"))).toBe(401);
  expect(await encerrar({ ...com(este.acesso), cookie: pessoa.cookie })).toBe(401);
  expect(await encerrar(com(este.acesso), "GET")).toBe(404);

  expect(await app.consultar(este.acesso)).toBe(200);
});

it("o mesmo Mac volta a entrar depois de sair", async () => {
  const pessoa = await ambiente.pessoa();
  const instalacao = instalacaoNova();
  const antes = await app.entrar(pessoa, instalacao);
  expect(await encerrar(com(antes.acesso))).toBe(204);

  const depois = await app.entrar(pessoa, instalacao);

  expect(depois.aparelho).toBe(antes.aparelho);
  expect(await app.consultar(depois.acesso)).toBe(200);
});

it("o pedido de encerrar que chega atrasado não derruba a entrada nova", async () => {
  const pessoa = await ambiente.pessoa();
  const instalacao = instalacaoNova();
  const antes = await app.entrar(pessoa, instalacao);
  const depois = await app.entrar(pessoa, instalacao);

  expect(await encerrar(com(antes.acesso))).toBe(401);

  expect(await app.consultar(depois.acesso)).toBe(200);
  expect(await encerrar(com(depois.acesso))).toBe(204);
});
