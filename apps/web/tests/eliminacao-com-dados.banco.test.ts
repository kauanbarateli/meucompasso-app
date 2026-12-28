/**
 * Uma conta com dados em todos os módulos sai inteira e a outra não muda uma linha. As tabelas
 * vêm do banco: uma tabela nova sem exemplar aqui, ou que a exclusão esqueça, reprova.
 */
import { simularRegistroDeExclusoes } from "@app/conectores/simulador-exclusoes";
import { criarEliminacao } from "@app/servidor/eliminacao";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it } from "vitest";
import { transacaoDaExclusao } from "../../../packages/servidor/banco.ts";
import { CAPACIDADES_DOS_APLICATIVOS } from "../servidor/aplicativos.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";
import { linhasDe, SEM_LINHA_DA_PESSOA, semear, tabelas } from "./eliminacao-apoio.ts";

const DIA = 24 * 60 * 60 * 1000;

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({
    conta: CONTA,
    modulos: MODULOS,
    capacidadesDosAplicativos: CAPACIDADES_DOS_APLICATIVOS,
  });
});
afterAll(() => ambiente?.fechar());

it("não sobra nada de A, e B fica igual, linha por linha", { timeout: 60_000 }, async () => {
  const [a, b] = [await ambiente.pessoa(), await ambiente.pessoa()];
  await semear(ambiente, a);
  await semear(ambiente, b);
  // Abre a transação de exclusão sintética para provar a política antes do fluxo completo.
  await ambiente.comoAdmin(
    `INSERT INTO account_erasures (owner_id, reason, started_at, retry_at) VALUES ($1, 'pedido', now(), now())`,
    [a.titular],
  );
  // A mesma transação consegue atualizar sua própria linha: a recusa seguinte é da política.
  const controle = await transacaoDaExclusao(ambiente.banco, a.titular, "app_eraser", (banco) =>
    sql<{ owner_id: string }>`UPDATE meeting_search_entries SET owner_id = ${a.titular}
      WHERE owner_id = ${a.titular} RETURNING owner_id`.execute(banco),
  );
  expect(controle.rows).toEqual([{ owner_id: a.titular }]);
  // O papel da exclusão não pode transferir a fala indexada de A para B.
  await expect(
    transacaoDaExclusao(ambiente.banco, a.titular, "app_eraser", (banco) =>
      sql`UPDATE meeting_search_entries SET owner_id = ${b.titular}
          WHERE owner_id = ${a.titular}`.execute(banco),
    ),
  ).rejects.toMatchObject({ code: "42501" });
  await ambiente.comoAdmin("DELETE FROM account_erasures WHERE owner_id = $1", [a.titular]);

  const referencia = async (pessoa: Pessoa) => {
    const [conta] = await ambiente.comoAdmin<{ ref: string }>(
      "SELECT diagnostic_ref::text AS ref FROM accounts WHERE owner_id = $1",
      [pessoa.titular],
    );
    return (conta as { ref: string }).ref;
  };
  const [refDeA, refDeB] = [await referencia(a), await referencia(b)];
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
  // Há índice nas duas contas antes da exclusão; a prova não pode passar por tabela vazia.
  expect(antesDeA["public.meeting_search_entries"]).toHaveLength(1);
  expect(antesDeB["public.meeting_search_entries"]).toHaveLength(1);
  const consumoDeB = await linhasDe(ambiente, refDeB);
  // Retratos, capas, documentos e exportações: tudo o que tem chave no armazenamento.
  const chaves = (
    await ambiente.comoAdmin<{ chave: string }>(
      `SELECT storage_key AS chave FROM stored_keys WHERE owner_id = $1
       UNION SELECT id FROM account_export_files WHERE owner_id = $1`,
      [a.titular],
    )
  ).map(({ chave }) => chave);
  expect(chaves.length).toBeGreaterThan(1);

  await ambiente.comoAdmin(
    `UPDATE accounts SET deletion_requested_at = $2, deletion_due_at = $2::timestamptz + interval '7 days'
     WHERE owner_id = $1`,
    [a.titular, ambiente.relogio.agora()],
  );
  const eliminacao = criarEliminacao({
    ...ambiente.fontes,
    registrar: () => {},
    registroDeExclusoes: simularRegistroDeExclusoes(),
  });
  ambiente.relogio.avancar(7 * DIA + 60_000);
  await eliminacao.executar();
  // As conexões sintéticas não têm provedor: a revogação esgota o prazo dela.
  ambiente.relogio.avancar(7 * DIA + 60_000);
  await eliminacao.executar();

  expect(await linhasDe(ambiente, a.titular)).toEqual({});
  expect(
    await ambiente.comoAdmin(
      "SELECT owner_id FROM meeting_search_entries WHERE owner_id IN ($1, $2) ORDER BY owner_id",
      [a.titular, b.titular],
    ),
  ).toEqual([{ owner_id: b.titular }]);
  // Saem pela fila de remoção, que repete o que o armazenamento recusar.
  expect(
    await ambiente.comoAdmin(
      "SELECT owner_id FROM storage_private.removal_queue WHERE storage_key = ANY($1::uuid[])",
      [chaves],
    ),
  ).toEqual(chaves.map(() => ({ owner_id: null })));
  expect(await linhasDe(ambiente, b.titular)).toEqual(antesDeB);
  expect(await linhasDe(ambiente, refDeB)).toEqual(consumoDeB);
  // O consumo fica na referência trocada até vencer, sem nada que a ligue de volta a alguém.
  const comAReferencia = Object.keys(await linhasDe(ambiente, refDeA));
  expect(comAReferencia).toContain("operation_diagnostics.account_usage");
  expect(comAReferencia.filter((tabela) => !tabela.startsWith("operation_diagnostics."))).toEqual(
    [],
  );
});
