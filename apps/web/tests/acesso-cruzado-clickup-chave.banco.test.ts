/** A e B com a chave do ClickUp: a mesma chave nas duas contas, e a conexão de uma vista da outra. */
import { provedorDoClickUp } from "@app/conexoes/servidor";
import { ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type Bancada, montarBancada, type Pessoa } from "./conexoes/apoio.ts";

const CHAVE = "pk_7_SINTETICA_FALSA";
let bancada: Bancada;

beforeAll(async () => {
  bancada = await montarBancada(undefined, [
    provedorDoClickUp(async () => Response.json({ user: { id: 7, username: "Conta sintética" } })),
  ]);
});
afterAll(() => bancada.fechar());

async function colar({ titular, cookie }: Pessoa, reconectar?: string) {
  const resposta = await bancada.rotas.chave(
    new Request(`${ORIGEM}/api/conexoes/clickup/chave`, {
      method: "POST",
      headers: {
        cookie,
        origin: ORIGEM,
        "x-app-account": titular,
        "content-type": "application/json",
      },
      body: JSON.stringify({ chave: CHAVE, permissoes: ["consultar_tarefas"], reconectar }),
    }),
    "clickup",
  );
  return {
    status: resposta.status,
    corpo: (await resposta.json()) as { conexao?: string },
  };
}

const estado = ({ titular }: Pessoa) =>
  bancada.ambiente.comoAdmin(
    "SELECT id, external_id, version, status FROM connections WHERE owner_id = $1",
    [titular],
  );

it("a mesma chave em duas contas não mistura nada, e a conexão alheia é como a ausente", async () => {
  const [a, b] = [await bancada.pessoa(), await bancada.pessoa()];
  const deB = await colar(b);
  const antes = await estado(b);

  const alheia = await colar(a, deB.corpo.conexao);
  const ausente = await colar(a, bancada.ambiente.novoId());
  expect(alheia).toEqual(ausente);
  expect(alheia.status).toBe(404);

  const deA = await colar(a);
  expect(deA.corpo.conexao).not.toBe(deB.corpo.conexao);
  expect(await estado(a)).toHaveLength(1);
  expect(await estado(b)).toEqual(antes);
});
