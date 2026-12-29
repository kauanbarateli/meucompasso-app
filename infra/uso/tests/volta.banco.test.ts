/** A volta a uma cópia não devolve conta apagada depois dela. */
import { appendFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { CONTA, MODULOS } from "../../../apps/web/servidor/montagem.ts";
import { instante } from "../../../packages/base/tempo.ts";
import { registroDeExclusoesEmArquivo } from "../../../packages/conectores/exclusoes-em-arquivo.ts";
import { type Ambiente, abrirAmbiente } from "../../../packages/testes/ambiente.ts";
import { reaplicarNaVolta } from "../volta.ts";

let ambiente: Ambiente;
let conexao: pg.Client;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: CONTA, modulos: MODULOS });
  conexao = new pg.Client(ambiente.configuracao(inject("banco").usuario));
  await conexao.connect();
});
afterAll(async () => {
  await conexao?.end();
  await ambiente?.fechar();
});

const arquivoNovo = () => join(mkdtempSync(join(tmpdir(), "volta-")), "exclusoes.jsonl");
const agora = new Date("2026-12-27T12:00:00.000Z");
const existem = async (titulares: string[]) =>
  (
    await ambiente.comoAdmin<{ id: string }>(
      'SELECT id FROM identity."user" WHERE id = ANY($1::uuid[])',
      [titulares],
    )
  ).map(({ id }) => id);

it("apaga de novo a conta anotada no arquivo, e só ela", async () => {
  const [a, b] = [await ambiente.pessoa(), await ambiente.pessoa()];
  const arquivo = arquivoNovo();
  const registro = registroDeExclusoesEmArquivo(arquivo);
  const exclusao = { kind: "account" as const, owner_id: a.titular };
  // Anotar duas vezes é o normal quando a exclusão é repetida.
  await registro.registrar(exclusao, instante(agora.toISOString()));
  await registro.registrar(exclusao, instante(agora.toISOString()));

  expect(await reaplicarNaVolta(conexao, arquivo, agora)).toBe(1);
  expect(await existem([a.titular, b.titular])).toEqual([b.titular]);
  expect(
    await ambiente.comoAdmin("SELECT owner_id FROM accounts WHERE owner_id = $1", [a.titular]),
  ).toEqual([]);
  // Sem arquivo, nada foi excluído ainda.
  expect(await reaplicarNaVolta(conexao, arquivoNovo(), agora)).toBe(0);
});

it("para na linha que não entende, sem apagar nada", async () => {
  const a = await ambiente.pessoa();
  const arquivo = arquivoNovo();
  await registroDeExclusoesEmArquivo(arquivo).registrar(
    { kind: "account", owner_id: a.titular },
    instante(agora.toISOString()),
  );
  appendFileSync(arquivo, '{"kind":"account","owner_id":');
  await expect(reaplicarNaVolta(conexao, arquivo, agora)).rejects.toThrow(/linha 2/);
  expect(await existem([a.titular])).toEqual([a.titular]);
});
