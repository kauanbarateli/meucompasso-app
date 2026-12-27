import { sql } from "kysely";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Ambiente, Pessoa } from "../../testes/ambiente.ts";
import type { Trabalho } from "../modulo.ts";
import { novaAnotacao } from "./apoio.ts";
import { abrirFila, contar, executorDe, semear } from "./fila-apoio.ts";
import { efeitoDeReferencia, moduloDaFila } from "./fila-de-teste.ts";

let ambiente: Ambiente;
let a: Pessoa;
let olhar: Trabalho["gravar"];
const modulos = [
  moduloDaFila("efeitos", efeitoDeReferencia, ["anotacao"]),
  moduloDaFila("olhar", { gravar: (...partes) => olhar(...partes) }),
];
beforeAll(async () => {
  ambiente = await abrirFila(modulos);
});
beforeEach(async () => {
  await ambiente.comoAdmin("DELETE FROM jobs");
  a = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

const de = (tabela: string, pessoa = a) =>
  contar(ambiente, tabela, `owner_id = '${pessoa.titular}'`);

describe("executar", () => {
  it("o trabalho que nasceu com a mudança roda depois, uma vez, com recibo", async () => {
    await a.comando("criarAnotacao", novaAnotacao("com trabalho"));
    const executor = executorDe(ambiente);

    await executor.executar();
    await executor.executar();

    expect(await de("test_marks")).toBe(1);
    expect(await de("test_effects")).toBe(1);
    expect(
      await ambiente.comoAdmin(
        `SELECT command, result, channel, client_id FROM operation_receipts
         WHERE owner_id = $1 AND entity_type = 'efeito'`,
        [a.titular],
      ),
    ).toEqual([
      { command: "criarEfeito", result: "applied", channel: "trabalho", client_id: "trabalho" },
    ]);
    expect(
      await ambiente.comoAdmin(
        "SELECT status, attempts, lease_until, finished_at FROM jobs WHERE owner_id = $1",
        [a.titular],
      ),
    ).toEqual([{ status: "done", attempts: 1, lease_until: null, finished_at: expect.any(Date) }]);
    expect(ambiente.diagnosticos.at(-1)).toMatchObject({
      evento: "trabalho",
      nome: "efeitos",
      canal: "trabalho",
      codigo: "ok",
      contagem: 1,
    });
  });
});

describe("cada trabalho preso ao titular dele", () => {
  it("mesmo sem filtro no código, o de A não lê nem altera o que é de B, e vice-versa", async () => {
    const b = await ambiente.pessoa();
    for (const pessoa of [a, b]) {
      await pessoa.comando("criarAnotacao", novaAnotacao(`só de ${pessoa.titular}`));
    }
    await ambiente.comoAdmin("DELETE FROM jobs");
    await semear(ambiente, a, "olhar");
    await semear(ambiente, b, "olhar");
    const vistos: unknown[] = [];
    olhar = async ({ banco, titular }) => {
      const notas = await sql<{ owner_id: string }>`SELECT owner_id FROM test_notes`.execute(banco);
      const fila = await sql<{ owner_id: string }>`SELECT owner_id FROM jobs`.execute(banco);
      // Tenta mexer em tudo: a política só alcança o do próprio titular.
      const mexidas = await sql`UPDATE jobs SET attempts = attempts`.execute(banco);
      vistos.push({
        titular,
        notas: [...new Set(notas.rows.map((linha) => linha.owner_id))],
        fila: [...new Set(fila.rows.map((linha) => linha.owner_id))],
        mexidas: Number(mexidas.numAffectedRows),
      });
    };

    await executorDe(ambiente).executar();

    expect(vistos).toHaveLength(2);
    for (const titular of [a.titular, b.titular]) {
      expect(vistos).toContainEqual({ titular, notas: [titular], fila: [titular], mexidas: 1 });
    }
  });
});
