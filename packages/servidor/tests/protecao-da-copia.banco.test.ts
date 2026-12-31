import { fuso } from "@app/base/tempo";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type Ambiente, ORIGEM, type Pessoa } from "../../testes/ambiente.ts";
import { criarApi } from "../api.ts";
import { comPrazoDaCopia, criarBanco } from "../banco.ts";
import { abrirAnotacoes, contaDeTeste, novaAnotacao } from "./apoio.ts";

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
  const outra = await comSenha();
  await ambiente.comoAdmin(`INSERT INTO recovery.changes (schema_name, table_name, key, recorded_at)
    VALUES ('sintetico', 'protecao', NULL, clock_timestamp() - interval '54 minutes')`);
  try {
    await provarAPausa(pessoa, outra);
  } finally {
    await ambiente.comoAdmin("UPDATE recovery.copy_control SET protection_enabled = true");
    await ambiente.comoAdmin(
      "DELETE FROM recovery.changes WHERE schema_name = 'sintetico' AND table_name = 'protecao'",
    );
  }
});

/** Uma conta cuja senha a prova conhece, para o pedido de exclusão valer. */
async function comSenha() {
  const email = "exclusao-na-pausa@exemplo.invalid";
  const senha = "Uma senha sintética longa para esta prova";
  const titular = await ambiente.identidade.criarAcesso({ nome: "Sintética", email, senha });
  await ambiente.banco.comoPessoa(titular, (banco) =>
    contaDeTeste.criar(
      banco,
      { titular, fuso: fuso("America/Fortaleza") },
      ambiente.relogio.agora(),
    ),
  );
  const cookie = await ambiente.identidade.entrar({ email, senha });
  const prova = await ambiente.identidade.provarSenha(
    new Request(ORIGEM, { headers: { cookie } }),
    titular,
    senha,
  );
  if (!prova) throw new Error("A senha sintética não foi provada.");
  return { titular, ...prova };
}

async function provarAPausa(pessoa: Pessoa, outra: Awaited<ReturnType<typeof comSenha>>) {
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
  // Na pausa, quem quer sair continua pedindo; apagar é só do papel da exclusão.
  const prazo = await ambiente.banco.comoPessoa(
    outra.titular,
    async (tx) => {
      const { rows } = await sql<{ prazo: Date | null }>`
        SELECT pedir_exclusao_atual(${outra.derivado}, ${outra.sessao}::uuid,
          ${ambiente.relogio.agora()}::timestamptz) AS prazo
      `.execute(tx);
      return rows[0]?.prazo;
    },
    { exclusaoDaConta: true, escreveNaConta: true },
  );
  expect(prazo).toBeInstanceOf(Date);
  await ambiente.comoAdmin("UPDATE recovery.copy_control SET protection_enabled = false");
  const retomada = await enviar();
  expect(retomada.status).toBe(200);
  const corpo = (await retomada.json()) as { receipt: { result: string } };
  expect(corpo.receipt.result).toBe("applied");
}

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
