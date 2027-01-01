/**
 * O que o banco apaga junto do pai entra no diário na mesma transação (ADR 0070): sem isto, a
 * cópia continuaria mostrando a regra, o vínculo ou o resumo que já saiu.
 */
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  EXEMPLARES_COMPARTILHADOS,
  semearTranscricao,
} from "../../../packages/testes/tests/exemplares.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: CONTA, modulos: MODULOS });
});
afterAll(() => ambiente?.fechar());

/** Uma conta com transcrição, calendário, regra, ocorrência, vínculo e resumo. */
async function semear(): Promise<Pessoa> {
  const pessoa = await ambiente.pessoa();
  for (const texto of [
    `INSERT INTO connections (owner_id, id, service, external_id, label, connected_at, changed_at, changed_channel)
       VALUES ($1, gen_random_uuid(), 'google', 'conta-' || $1::uuid::text, 'Conta sintética', now(), now(), 'web')`,
    `INSERT INTO google_calendars (owner_id, id, connection_id, external_id, name, visible, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), id, 'calendario', 'Calendário sintético', true, now(), 'web'
         FROM connections WHERE owner_id = $1`,
    ...EXEMPLARES_COMPARTILHADOS.filter((comando) =>
      /INTO meeting_(calendar|occurrence)/.test(comando),
    ),
  ]) {
    await ambiente.comoAdmin(texto, [pessoa.titular]);
  }
  await semearTranscricao((texto, valores) => ambiente.comoAdmin(texto, valores), pessoa.titular);
  return pessoa;
}

const anotadas = (pessoa: Pessoa) =>
  ambiente.comoAdmin<{ entity_type: string; entity_id: string }>(
    `SELECT entity_type, entity_id FROM change_log
      WHERE owner_id = $1 AND entity_type IN
        ('regraDeTranscricaoPorCalendario', 'vinculoDeTranscricao', 'resumoDaReuniao',
         'procuraDeTarefas', 'sugestaoDeTarefa')
      ORDER BY change_number`,
    [pessoa.titular],
  );

const identificadores = async (pessoa: Pessoa) => {
  const [linha] = await ambiente.comoAdmin<{
    regra: string;
    documento: string;
    calendario: string;
  }>(
    `SELECT r.id AS regra, l.document_id AS documento, r.calendar_id AS calendario
       FROM meeting_calendar_rules r JOIN meeting_event_links l USING (owner_id)
      WHERE r.owner_id = $1`,
    [pessoa.titular],
  );
  if (!linha) throw new Error("A massa sintética não foi semeada.");
  return linha;
};

it("apagar a transcrição anota o resumo, o vínculo e as sugestões que saem com ela", async () => {
  const pessoa = await semear();
  const { documento } = await identificadores(pessoa);
  const [decisao] = await ambiente.comoAdmin<{ id: string }>(
    "SELECT id FROM meeting_suggestion_decisions WHERE owner_id = $1",
    [pessoa.titular],
  );

  await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    sql`DELETE FROM drive_transcripts WHERE id = ${documento}`.execute(banco),
  );

  const linhas = await anotadas(pessoa);
  expect(linhas).toHaveLength(4);
  expect(linhas).toEqual(
    expect.arrayContaining([
      { entity_type: "procuraDeTarefas", entity_id: documento },
      { entity_type: "sugestaoDeTarefa", entity_id: decisao?.id },
      { entity_type: "resumoDaReuniao", entity_id: documento },
      { entity_type: "vinculoDeTranscricao", entity_id: documento },
    ]),
  );
});

it("apagar o calendário anota a regra e o vínculo que saem com ele", async () => {
  const pessoa = await semear();
  const { regra, documento, calendario } = await identificadores(pessoa);

  await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    sql`DELETE FROM google_calendars WHERE id = ${calendario}`.execute(banco),
  );

  const linhas = await anotadas(pessoa);
  expect(linhas).toHaveLength(2);
  expect(linhas).toEqual(
    expect.arrayContaining([
      { entity_type: "regraDeTranscricaoPorCalendario", entity_id: regra },
      { entity_type: "vinculoDeTranscricao", entity_id: documento },
    ]),
  );
});

it("apagar a filha direto, como faz a exclusão da conta, não anota", async () => {
  const pessoa = await semear();

  await ambiente.banco.comoPessoa(pessoa.titular, async (banco) => {
    await sql`DELETE FROM meeting_event_links`.execute(banco);
    await sql`DELETE FROM meeting_summary_state`.execute(banco);
    await sql`DELETE FROM meeting_suggestion_state`.execute(banco);
    await sql`DELETE FROM meeting_suggestion_decisions`.execute(banco);
  });

  expect(await anotadas(pessoa)).toEqual([]);
});
