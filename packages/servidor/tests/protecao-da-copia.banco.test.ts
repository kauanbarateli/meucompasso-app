import { sql } from "kysely";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type Ambiente, ORIGEM } from "../../testes/ambiente.ts";
import { criarApi } from "../api.ts";
import { comPrazoDaCopia, criarBanco } from "../banco.ts";
import { abrirAnotacoes, novaAnotacao } from "./apoio.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
  await ambiente.comoAdmin(
    "UPDATE recovery.copy_control SET configured = true, protection_enabled = true",
  );
});
afterAll(async () => {
  await ambiente.fechar();
});

it("pausa comandos sem recibo, preserva leitura e exclusão e retoma pelo interruptor", async () => {
  const pessoa = await ambiente.pessoa();
  const outra = await ambiente.pessoa();
  await ambiente.comoAdmin(`INSERT INTO recovery.changes (schema_name, table_name, key, recorded_at)
    VALUES ('sintetico', 'protecao', NULL, clock_timestamp() - interval '54 minutes')`);
  const api = criarApi(ambiente.fontes);
  const envelope = pessoa.envelope("criarAnotacao", novaAnotacao("Sintético"));
  const enviar = () =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(envelope),
      }),
    );
  const bloqueada = await enviar();
  expect(bloqueada.status).toBe(503);
  const { error: erro } = (await bloqueada.json()) as { error: { code: string; message: string } };
  expect(erro.code).toBe("indisponivel");
  expect(erro.message).toMatch(/gravações.*pausadas/i);
  expect(
    await ambiente.comoAdmin(
      "SELECT operation_id FROM operation_receipts WHERE operation_id = $1",
      [envelope.operation_id],
    ),
  ).toEqual([]);
  const leitura = await api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/listaDeAnotacoes`, { headers: pessoa.cabecalhos }),
  );
  expect(leitura.status).toBe(200);
  await ambiente.banco.comoPessoa(
    outra.titular,
    async (tx) => {
      await sql`SELECT delete_current_account()`.execute(tx);
    },
    { exclusaoDaConta: true },
  );
  await ambiente.comoAdmin("UPDATE recovery.copy_control SET protection_enabled = false");
  try {
    const retomada = await enviar();
    expect(retomada.status).toBe(200);
    const corpo = (await retomada.json()) as { receipt: { result: string } };
    expect(corpo.receipt.result).toBe("applied");
  } finally {
    await ambiente.comoAdmin("UPDATE recovery.copy_control SET protection_enabled = true");
    await ambiente.comoAdmin(
      "DELETE FROM recovery.changes WHERE schema_name = 'sintetico' AND table_name = 'protecao'",
    );
  }
});

it("um pedido autorizado conserva a autorização e não inicia consulta após o prazo", async () => {
  const pessoa = await ambiente.pessoa();
  let agora = 0;
  await comPrazoDaCopia(
    ambiente.banco,
    async () => {
      await ambiente.comoAdmin(`INSERT INTO recovery.changes (schema_name, table_name, key, recorded_at)
      VALUES ('sintetico', 'prazo', NULL, clock_timestamp() - interval '54 minutes')`);
      try {
        agora = 29_999;
        await ambiente.banco.comoPessoa(pessoa.titular, async (tx) => {
          await sql`SELECT 1`.execute(tx);
        });
        agora = 30_000;
        await expect(ambiente.banco.comoPessoa(pessoa.titular, async () => {})).rejects.toThrow(
          /pausadas/,
        );
        await expect(ambiente.banco.conexoes.query("SELECT 1")).rejects.toThrow(/pausadas/);
      } finally {
        await ambiente.comoAdmin(
          "DELETE FROM recovery.changes WHERE schema_name = 'sintetico' AND table_name = 'prazo'",
        );
      }
    },
    () => agora,
  );
});

it("recusa uma consulta que esperou conexão além do prazo do pedido", async () => {
  const banco = criarBanco({ ...ambiente.configuracao("app_service"), max: 1 });
  let agora = 0;
  try {
    await comPrazoDaCopia(
      banco,
      async () => {
        const ocupada = await banco.conexoes.connect();
        const esperando = banco.conexoes.query("SELECT 1");
        agora = 30_000;
        ocupada.release();
        await expect(esperando).rejects.toThrow(/pausadas/);
      },
      () => agora,
    );
  } finally {
    await banco.fechar();
  }
});

it("o papel do serviço recebe o limite do banco mesmo fora de comoPessoa", async () => {
  const resultado = await ambiente.banco.conexoes.query<{ limite: string }>(
    "SELECT current_setting('transaction_timeout') AS limite",
  );
  expect(resultado.rows[0]?.limite).toBe("20s");
});

it("sem cópia configurada não fecha; ao configurar fecha para a mesma pendência antiga", async () => {
  await ambiente.comoAdmin(`INSERT INTO recovery.changes (schema_name, table_name, key, recorded_at)
    VALUES ('sintetico', 'configuracao', NULL, clock_timestamp() - interval '55 minutes')`);
  try {
    await ambiente.comoAdmin("UPDATE recovery.copy_control SET configured = false");
    expect(
      (
        await ambiente.banco.conexoes.query<{ bloqueada: boolean }>(
          "SELECT recovery.write_blocked() AS bloqueada",
        )
      ).rows[0]?.bloqueada,
    ).toBe(false);
    await ambiente.comoAdmin(
      "UPDATE recovery.copy_control SET configured = true, protection_enabled = true",
    );
    expect(
      (
        await ambiente.banco.conexoes.query<{ bloqueada: boolean }>(
          "SELECT recovery.write_blocked() AS bloqueada",
        )
      ).rows[0]?.bloqueada,
    ).toBe(true);
  } finally {
    await ambiente.comoAdmin(
      "DELETE FROM recovery.changes WHERE schema_name = 'sintetico' AND table_name = 'configuracao'",
    );
    await ambiente.comoAdmin(
      "UPDATE recovery.copy_control SET configured = true, protection_enabled = true",
    );
  }
});

it("o trabalho após a resposta não herda o prazo do pedido", async () => {
  const { foraDoPrazoDaCopia } = await import("../banco.ts");
  let agora = 0;
  await comPrazoDaCopia(
    ambiente.banco,
    async () => {
      agora = 30_000;
      await expect(ambiente.banco.conexoes.query("SELECT 1")).rejects.toThrow(/pausadas/);
      await expect(
        foraDoPrazoDaCopia(() => ambiente.banco.conexoes.query("SELECT 1")),
      ).resolves.toBeDefined();
    },
    () => agora,
  );
});
