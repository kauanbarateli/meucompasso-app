import assert from "node:assert/strict";
import { test } from "node:test";
import type pg from "pg";
import { executarUmaRodada } from "../executor.ts";

function conexao(obtida: boolean) {
  const comandos: string[] = [];
  let fechou = false;
  return {
    comandos,
    fechou: () => fechou,
    cliente: {
      async query(comando: string) {
        comandos.push(comando);
        return { rows: [{ obtida }] };
      },
      async end() {
        fechou = true;
      },
    } as unknown as Pick<pg.Client, "query" | "end">,
  };
}

test("uma rodada externa só começa com a trava e libera ao concluir", async () => {
  const banco = conexao(true);
  let chamadas = 0;
  assert.equal(
    await executarUmaRodada(
      async () => banco.cliente,
      async () => {
        chamadas++;
      },
    ),
    "executada",
  );
  assert.equal(chamadas, 1);
  assert.equal(banco.comandos.length, 2);
  assert.equal(banco.fechou(), true);
});

test("uma rodada concorrente não copia", async () => {
  const banco = conexao(false);
  assert.equal(
    await executarUmaRodada(
      async () => banco.cliente,
      async () => assert.fail(),
    ),
    "em_curso",
  );
  assert.equal(banco.comandos.length, 1);
  assert.equal(banco.fechou(), true);
});

test("falha da cópia também libera a trava", async () => {
  const banco = conexao(true);
  await assert.rejects(
    executarUmaRodada(
      async () => banco.cliente,
      async () => {
        throw new Error("falha");
      },
    ),
    /falha/,
  );
  assert.equal(banco.comandos.length, 2);
  assert.equal(banco.fechou(), true);
});
