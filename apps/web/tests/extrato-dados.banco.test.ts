/** Isolamento e ciclo de vida das linhas de extrato, com dados sintéticos. */
import { conferirLinhasDoExtrato } from "@app/financas/servidor";
import type { Contexto } from "@app/servidor/modulo";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterEach, beforeEach, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
beforeEach(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
});
afterEach(() => ambiente?.fechar());

const noContexto = <T>(pessoa: Pessoa, trabalho: (contexto: Contexto) => Promise<T>) =>
  ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    trabalho({
      banco,
      titular: pessoa.titular,
      fuso: "UTC" as Contexto["fuso"],
      agora: ambiente.relogio.agora(),
    }),
  );

it("B não lê os dados de A; a cópia os inclui e a exclusão os retira", async () => {
  const conta = ambiente.novoId();
  const lote = ambiente.novoId();
  const resposta = await a.comando("criarContaBancaria", {
    entity_id: conta,
    changes: {
      name: { next: "Banco sintético" },
      kind: { next: "corrente" },
      initial_cents: { next: 0 },
    },
  });
  expect(resposta.corpo.receipt.result).toBe("applied");
  await ambiente.comoAdmin(
    `INSERT INTO statement_import_maps (owner_id, account_id, mapping, changed_at, ofx_bank_id, ofx_branch_id, ofx_account_id)
      VALUES ($1, $2, '{"data":"dia_mes_ano"}', now(), '001', '123', '007')`,
    [a.titular, conta],
  );
  await ambiente.comoAdmin(
    `INSERT INTO statement_import_batches (owner_id, id, account_id, created_at, changed_at, changed_channel)
      VALUES ($1, $2, $3, now(), now(), 'web')`,
    [a.titular, lote, conta],
  );
  await ambiente.comoAdmin(
    `INSERT INTO statement_import_rows (owner_id, batch_id, account_id, row_number, occurred_on,
      description, amount_cents, occurrence, action, entry_id, entry_version, bill_id, bill_version,
      payment_id, payment_version, ofx_bank_id, ofx_branch_id, ofx_account_id, ofx_fitid)
      VALUES ($1, $2, $3, 1, '2026-03-16', 'Descrição sintética', -300, 1, 'create', NULL, NULL, NULL, NULL, NULL, NULL, '001', '123', '007', '=fitid-sintetico')`,
    [a.titular, lote, conta],
  );
  await expect(
    ambiente.comoAdmin(
      "UPDATE statement_import_maps SET ofx_account_id = NULL WHERE owner_id = $1 AND account_id = $2",
      [a.titular, conta],
    ),
  ).rejects.toMatchObject({ code: "23514" });
  await expect(
    ambiente.comoAdmin(
      "UPDATE statement_import_rows SET ofx_fitid = NULL WHERE owner_id = $1 AND batch_id = $2",
      [a.titular, lote],
    ),
  ).rejects.toMatchObject({ code: "23514" });
  for (const tabela of [
    "statement_import_maps",
    "statement_import_batches",
    "statement_import_rows",
  ]) {
    const deB = await noContexto(b, (contexto) =>
      sql`SELECT * FROM ${sql.table(tabela)} WHERE owner_id = ${a.titular}`.execute(contexto.banco),
    );
    expect(deB.rows).toEqual([]);
  }
  const financas = MODULOS.find(({ id }) => id === "financas");
  if (!financas) throw new Error("Finanças ausentes.");
  const exportar = "exportar" in financas.dadosDaConta ? financas.dadosDaConta.exportar : undefined;
  if (!exportar) throw new Error("Cópia de finanças ausente.");
  const copia = await noContexto(a, exportar);
  expect(copia).toMatchObject({
    mapas_extrato: [
      { account_id: conta, ofx_bank_id: "001", ofx_branch_id: "123", ofx_account_id: "007" },
    ],
    lotes_extrato: [{ id: lote, account_id: conta }],
    linhas_extrato: [
      {
        batch_id: lote,
        description: "Descrição sintética",
        amount_cents: -300,
        ofx_fitid: "=fitid-sintetico",
      },
    ],
  });
  await noContexto(a, financas.dadosDaConta.excluirDoTitular);
  for (const tabela of [
    "statement_import_maps",
    "statement_import_batches",
    "statement_import_rows",
  ]) {
    expect(
      await ambiente.comoAdmin(`SELECT * FROM ${tabela} WHERE owner_id = $1`, [a.titular]),
    ).toEqual([]);
  }
});

it("a conferência lê as linhas já confirmadas sem gravar e respeita valores ocultos", async () => {
  const conta = ambiente.novoId();
  const lote = ambiente.novoId();
  expect(
    (
      await a.comando("criarContaBancaria", {
        entity_id: conta,
        changes: {
          name: { next: "Banco de prova" },
          kind: { next: "corrente" },
          initial_cents: { next: 0 },
        },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  await ambiente.comoAdmin(
    `INSERT INTO statement_import_batches (owner_id, id, account_id, created_at, changed_at, changed_channel)
      VALUES ($1, $2, $3, now(), now(), 'web')`,
    [a.titular, lote, conta],
  );
  await ambiente.comoAdmin(
    `INSERT INTO statement_import_rows (owner_id, batch_id, account_id, row_number, occurred_on,
      description, amount_cents, occurrence, action, entry_id, entry_version, bill_id, bill_version,
      payment_id, payment_version)
      VALUES ($1, $2, $3, 1, '2026-03-16', 'Compra sintética', -300, 1, 'create', NULL, NULL, NULL, NULL, NULL, NULL)`,
    [a.titular, lote, conta],
  );
  const linhas = [
    { linha: 1, dia: "2026-03-16", descricao: "Compra sintética", centavos: -300 },
    { linha: 2, dia: "2026-03-16", descricao: "Compra sintética", centavos: -300 },
    { linha: 3, erro: "data_invalida" as const },
  ];
  const antes = await ambiente.comoAdmin(
    "SELECT * FROM statement_import_rows WHERE owner_id = $1",
    [a.titular],
  );
  const resposta = await noContexto(a, (contexto) =>
    conferirLinhasDoExtrato(contexto, conta, linhas),
  );
  expect(resposta?.linhas.map((linha) => linha.situacao)).toEqual(["conhecida", "nova", "erro"]);
  expect(
    await noContexto(b, (contexto) => conferirLinhasDoExtrato(contexto, conta, linhas)),
  ).toBeNull();
  expect(
    await ambiente.comoAdmin("SELECT * FROM statement_import_rows WHERE owner_id = $1", [
      a.titular,
    ]),
  ).toEqual(antes);
  expect(
    (
      await a.comando("mudarValoresOcultos", {
        entity_id: a.titular,
        observed_version: 1,
        changes: { hidden: { seen: false, next: true } },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  expect(
    await noContexto(a, (contexto) => conferirLinhasDoExtrato(contexto, conta, linhas)),
  ).toMatchObject({ oculto: true, linhas: [] });
  const oculta = await noContexto(a, (contexto) =>
    conferirLinhasDoExtrato(contexto, conta, linhas, {
      instituicao: "001",
      agencia: "123",
      conta: "007",
    }),
  );
  expect(oculta).not.toHaveProperty("identidadeConta");
  expect(oculta?.linhas).toEqual([]);
});

it("uma linha não pode apontar para outra conta bancária do mesmo titular", async () => {
  const uma = ambiente.novoId();
  const outra = ambiente.novoId();
  const lote = ambiente.novoId();
  for (const id of [uma, outra]) {
    expect(
      (
        await a.comando("criarContaBancaria", {
          entity_id: id,
          changes: {
            name: { next: "Banco sintético" },
            kind: { next: "corrente" },
            initial_cents: { next: 0 },
          },
        })
      ).corpo.receipt.result,
    ).toBe("applied");
  }
  await ambiente.comoAdmin(
    `INSERT INTO statement_import_batches (owner_id, id, account_id, created_at, changed_at, changed_channel)
      VALUES ($1, $2, $3, now(), now(), 'web')`,
    [a.titular, lote, uma],
  );
  await expect(
    ambiente.comoAdmin(
      `INSERT INTO statement_import_rows (owner_id, batch_id, account_id, row_number, occurred_on,
      description, amount_cents, occurrence, action, entry_id, entry_version, bill_id, bill_version,
      payment_id, payment_version)
      VALUES ($1, $2, $3, 1, '2026-03-16', 'Descrição sintética', -300, 1, 'create', NULL, NULL, NULL, NULL, NULL, NULL)`,
      [a.titular, lote, outra],
    ),
  ).rejects.toThrow();
});
