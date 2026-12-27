/**
 * A exclusão reposta depois de restaurar apaga por um caminho próprio, sem os módulos. Com a
 * mesma massa da exclusão normal (LG-02) e as tabelas lidas do banco, ela chega ao mesmo
 * resultado: nada de A em tabela nenhuma de esquema nenhum, e B no lugar.
 */
import pg from "pg";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { CAPACIDADES_DOS_APLICATIVOS } from "../../../apps/web/servidor/aplicativos.ts";
import { CONTA, MODULOS } from "../../../apps/web/servidor/montagem.ts";
import {
  linhasDe,
  SEM_LINHA_DA_PESSOA,
  semear,
  tabelas,
} from "../../../apps/web/tests/eliminacao-apoio.ts";
import { type Ambiente, abrirAmbiente } from "../../../packages/testes/ambiente.ts";
import { reaplicar } from "../exclusoes.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({
    conta: CONTA,
    modulos: MODULOS,
    capacidadesDosAplicativos: CAPACIDADES_DOS_APLICATIVOS,
  });
});
afterAll(() => ambiente?.fechar());

it("a reaplicação também não deixa nada de A, e B fica", { timeout: 60_000 }, async () => {
  const [a, b] = [await ambiente.pessoa(), await ambiente.pessoa()];
  await semear(ambiente, a);
  await semear(ambiente, b);
  // Os códigos curtos levam o titular no valor, sem coluna própria.
  for (const { titular } of [a, b]) {
    await ambiente.comoAdmin(
      `INSERT INTO identity.verification (identifier, value, "expiresAt")
         VALUES ('codigo-sintetico', $1, now() + interval '1 hour')`,
      [titular],
    );
  }
  const chaves = (
    await ambiente.comoAdmin<{ chave: string }>(
      `SELECT storage_key AS chave FROM stored_keys WHERE owner_id = $1
       UNION SELECT id FROM account_export_files WHERE owner_id = $1`,
      [a.titular],
    )
  ).map(({ chave }) => chave);
  expect(chaves.length).toBeGreaterThan(1);
  // Pelo serviço, a fila de remoção guarda de quem é cada chave.
  await ambiente.comoAdmin(
    "UPDATE storage_private.removal_queue SET owner_id = $1 WHERE storage_key = ANY($2::uuid[])",
    [a.titular, chaves],
  );
  const [conta] = await ambiente.comoAdmin<{ ref: string }>(
    "SELECT diagnostic_ref::text AS ref FROM accounts WHERE owner_id = $1",
    [a.titular],
  );
  const refDeA = (conta as { ref: string }).ref;
  // Toda tabela com a pessoa tem exemplar: uma vazia passaria sem provar nada.
  const antesDeA = {
    ...(await linhasDe(ambiente, refDeA)),
    ...(await linhasDe(ambiente, a.titular)),
  };
  const semExemplar = (await tabelas(ambiente))
    .filter(({ tabela, comTitular }) => comTitular && !SEM_LINHA_DA_PESSOA.has(tabela))
    .map(({ tabela }) => tabela)
    .filter((tabela) => !antesDeA[tabela]);
  expect(semExemplar).toEqual([]);
  const antesDeB = await linhasDe(ambiente, b.titular);

  const conexao = new pg.Client(ambiente.configuracao(inject("banco").usuario));
  await conexao.connect();
  try {
    const exclusao = { kind: "account" as const, owner_id: a.titular };
    expect(await reaplicar(conexao, [exclusao])).toEqual({ reaplicadas: 1, semEfeito: 0 });
    // Repor de novo não acha o que apagar, e nada abaixo pode ter mudado por causa disso.
    expect(await reaplicar(conexao, [exclusao])).toEqual({ reaplicadas: 0, semEfeito: 1 });
  } finally {
    await conexao.end();
  }

  expect(await linhasDe(ambiente, a.titular)).toEqual({});
  // As chaves continuam na fila, sem titular: apagar a linha deixaria o arquivo para sempre.
  expect(
    await ambiente.comoAdmin(
      "SELECT owner_id FROM storage_private.removal_queue WHERE storage_key = ANY($1::uuid[])",
      [chaves],
    ),
  ).toEqual(chaves.map(() => ({ owner_id: null })));
  const depoisDeB = await linhasDe(ambiente, b.titular);
  // A apuração da atividade, chamada pela saída de A, pode publicar mais dias de B.
  const projecao = "activity_private.useful_activity";
  expect(depoisDeB[projecao]).toEqual(expect.arrayContaining(antesDeB[projecao] as string[]));
  expect({ ...depoisDeB, [projecao]: [] }).toEqual({ ...antesDeB, [projecao]: [] });
  // O consumo fica na referência trocada, como na exclusão normal (ADR 0084).
  const consumo = ["operation_diagnostics.account_usage", "operation_diagnostics.events"];
  expect(
    Object.keys(await linhasDe(ambiente, refDeA)).filter((tabela) => !consumo.includes(tabela)),
  ).toEqual([]);
});
