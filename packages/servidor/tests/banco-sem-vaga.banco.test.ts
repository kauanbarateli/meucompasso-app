/** Sem conexão livre no prazo, a falha chega com o código que o diagnóstico já conhece. */
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Ambiente } from "../../testes/ambiente.ts";
import { type Banco, criarBanco } from "../banco.ts";
import { descreverFalha } from "../lib/diagnostico.ts";
import { abrirAnotacoes } from "./apoio.ts";

let ambiente: Ambiente;
let banco: Banco;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
  banco = criarBanco({
    ...ambiente.configuracao("app_service"),
    max: 1,
    connectionTimeoutMillis: 200,
  });
});
afterAll(async () => {
  await banco?.conexoes.end();
  await ambiente?.fechar();
});

it("com o pool ocupado, a transação e a consulta direta saem com 53300", async () => {
  const ocupada = await banco.conexoes.connect();
  try {
    for (const pedido of [
      () => banco.comoExecutor((transacao) => sql`SELECT 1`.execute(transacao)),
      // A identidade usa o pool direto, e o `query` dele pega a conexão por outro caminho.
      () => banco.conexoes.query("SELECT 1"),
    ]) {
      const erro = await pedido().then(
        () => null,
        (falha: unknown) => falha,
      );
      expect(erro).toMatchObject({ code: "53300" });
      expect(descreverFalha(erro).sqlstate).toBe("53300");
    }
  } finally {
    ocupada.release();
  }
});
