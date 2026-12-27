import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { contaDaFila } from "../../../packages/servidor/tests/fila-de-teste.ts";
import { type Ambiente, abrirAmbiente } from "../../../packages/testes/ambiente.ts";
import { tratarFalhas } from "../falhas.ts";

let ambiente: Ambiente;
const TITULAR = "0198a000-0000-7000-8000-00000000000a";
const OUTRO = "0198a000-0000-7000-8000-00000000000b";
const FALHOU = "0198a000-0000-7000-8000-000000000001";
const FEITO = "0198a000-0000-7000-8000-000000000002";
const REGISTRO = "0198a000-0000-7000-8000-000000000003";

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: [], conta: { ...contaDaFila, criar: async () => {} } });
  for (const titular of [TITULAR, OUTRO]) {
    await ambiente.comoAdmin(
      "INSERT INTO accounts (owner_id, timezone, created_at) VALUES ($1, 'UTC', now())",
      [titular],
    );
    // O mesmo identificador de trabalho nas duas contas.
    await ambiente.comoAdmin(
      `INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at, status,
                         attempts, error_type, error_code, finished_at)
       VALUES ($1, $2, 'avisos', 'tarefa', $3, now(), 'failed', 8, 'TypeError', NULL,
               '2026-03-16T14:00:00Z')`,
      [titular, FALHOU, REGISTRO],
    );
  }
  await ambiente.comoAdmin(
    `INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at, status, finished_at)
     VALUES ($1, $2, 'avisos', 'tarefa', $3, now(), 'done', now())`,
    [TITULAR, FEITO, REGISTRO],
  );
});
afterAll(() => ambiente?.fechar());

async function rodar(...argumentos: string[]) {
  const linhas: string[] = [];
  await tratarFalhas(ambiente.banco, argumentos, (linha) => linhas.push(linha));
  return linhas;
}

const situacoes = () =>
  ambiente.comoAdmin(
    `SELECT owner_id, status, attempts, run_at, finished_at, error_type FROM jobs
     WHERE id = $1 ORDER BY owner_id`,
    [FALHOU],
  );

describe("falhas definitivas", () => {
  it("o mesmo identificador em duas contas: cada referência devolve uma falha só", async () => {
    const lista = await rodar("listar");
    expect(lista).toHaveLength(2);
    const numeros = lista.map((linha) => linha.split(" · ")[0] as string);
    expect(numeros.every((numero) => /^\d+$/.test(numero))).toBe(true);
    expect(new Set(numeros).size).toBe(2);
    expect(lista[0]?.split(" · ").slice(1)).toEqual([
      "módulo avisos",
      "registro tarefa",
      "8 tentativas",
      "erro TypeError",
      "2026-03-16T14:00:00.000Z",
    ]);
    // Nem a conta nem os identificadores aparecem.
    expect(lista.join()).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);

    expect(await rodar("reprocessar", numeros[0] as string)).toEqual(["Voltou à fila."]);

    expect(await rodar("listar")).toEqual([lista[1]]);
    expect(await situacoes()).toEqual([
      {
        owner_id: TITULAR,
        status: "pending",
        attempts: 0,
        run_at: null,
        finished_at: null,
        error_type: null,
      },
      expect.objectContaining({ owner_id: OUTRO, status: "failed", attempts: 8 }),
    ]);
    expect(await rodar("reprocessar", numeros[0] as string)).toEqual([
      "Não há falha definitiva com esse número.",
    ]);
    expect(await rodar("reprocessar", numeros[1] as string)).toEqual(["Voltou à fila."]);
    expect(await rodar("listar")).toEqual(["Nenhuma falha definitiva."]);
  });

  it.each([
    [["apagar"]],
    [["reprocessar"]],
    [["reprocessar", FALHOU]],
    [["reprocessar", "1 OR 1"]],
  ])("com %j não faz nada", async (argumentos) => {
    await expect(rodar(...argumentos)).rejects.toThrow(/Use:/);
  });
});
