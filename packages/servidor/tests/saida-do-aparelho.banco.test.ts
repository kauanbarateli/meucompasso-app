/** Sair pelo aplicativo encerra o aparelho de quem pede, e nenhum outro (ADR 0074). */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { type Ambiente, ORIGEM } from "../../testes/ambiente.ts";
import { instalacaoNova, mac } from "./aparelhos-apoio.ts";
import { abrirAnotacoes } from "./apoio.ts";
import { prepararAutorizacao } from "./autorizacao-apoio.ts";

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
  expect(await encerrar(com(este.acesso))).toBe(204);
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

it("cliente de fora não encerra aparelhos", async () => {
  const fluxo = await prepararAutorizacao(ambiente);
  const codigo = (await fluxo.obterCodigo()).searchParams.get("code");
  if (!codigo) throw new Error("Código sintético ausente.");
  const troca = await fluxo.trocar(codigo);
  expect(troca.status).toBe(200);
  const token = (await troca.json()) as { access_token: string };
  const proprio = await app.entrar(fluxo.a);
  expect(await encerrar(com(token.access_token))).toBe(401);
  expect(await app.consultar(proprio.acesso)).toBe(200);
});

// O Next entrega o POST sem corpo como um fluxo vazio: a rota não pode exigir corpo nulo.
it.each([
  ["vazio", ""],
  ["que aponta outro aparelho", "outro"],
])("o corpo %s é ignorado e só o aparelho do acesso é encerrado", async (_nome, corpo) => {
  const pessoa = await ambiente.pessoa();
  const [este, outro] = [await app.entrar(pessoa), await app.entrar(pessoa)];

  const resposta = await ambiente.identidade.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/aparelho/encerrar`, {
      method: "POST",
      headers: com(este.acesso),
      body: corpo && JSON.stringify({ aparelho: outro.aparelho }),
    }),
    ambiente.relogio.agora(),
  );

  expect(resposta.status).toBe(204);
  expect(await app.consultar(este.acesso)).toBe(401);
  expect(await app.consultar(outro.acesso)).toBe(200);
});

it("duas repetições ao mesmo tempo recebem 204", async () => {
  const pessoa = await ambiente.pessoa();
  const este = await app.entrar(pessoa);
  // Com a linha presa, as duas começam vendo a ligação viva: a segunda só a vê encerrada relendo.
  const trava = await ambiente.banco.conexoes.connect();
  try {
    await trava.query("BEGIN");
    await trava.query("SELECT 1 FROM identity.device WHERE owner_id = $1 AND id = $2 FOR UPDATE", [
      pessoa.titular,
      este.aparelho,
    ]);
    const duas = [encerrar(com(este.acesso)), encerrar(com(este.acesso))];
    await vi.waitFor(
      async () => {
        const [linha] = await ambiente.comoAdmin<{ paradas: number }>(
          "SELECT count(*)::int AS paradas FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE 'UPDATE identity.device%'",
        );
        expect(linha?.paradas).toBe(2);
      },
      { timeout: 4000, interval: 20 },
    );
    await trava.query("COMMIT");
    expect(await Promise.all(duas)).toEqual([204, 204]);
  } finally {
    await trava.query("ROLLBACK");
    trava.release();
  }
}, 20000);
