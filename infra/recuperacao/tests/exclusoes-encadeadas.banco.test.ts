import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { criarArmazem } from "../armazem.ts";
import { copiar } from "../copia.ts";
import { type Exclusao, lerExclusoes, registrarExclusao } from "../exclusoes.ts";
import { restaurar } from "../restauracao.ts";
import { criarArmazenamentoSimulado } from "../simulado.ts";
import { enviarArquivo, excluirConversaPelaApi, pdf, titulares } from "../sinteticos.ts";
import { type Cenario, criarCenario, VARIAS_VOLTAS } from "./apoio.ts";

let cenario: Cenario;
const pastas: string[] = [];
const agora = () => new Date("2026-12-26T12:00:00.000Z");

beforeAll(async () => {
  cenario = await criarCenario(inject("banco"));
});
afterAll(async () => {
  await cenario.fechar();
  await Promise.all(pastas.map((pasta) => rm(pasta, { recursive: true, force: true })));
});

async function montagem() {
  const origem = await cenario.origem();
  const [a, b] = (await titulares(origem.servidor)) as [string, string];
  const pasta = await mkdtemp(join(tmpdir(), "exclusoes-encadeadas-"));
  pastas.push(pasta);
  const drive = criarArmazenamentoSimulado();
  const armazem = criarArmazem({ pasta, chave: randomBytes(32) });
  const sql = <T = Record<string, unknown>>(comando: string, valores: unknown[] = []) =>
    cenario.sql<T>(origem.base, comando, valores);
  return {
    a,
    b,
    sql,
    excluirConversa: (id: string) =>
      excluirConversaPelaApi(
        cenario.servico(origem.base),
        { email: "a@exemplo.invalid", titular: a },
        id,
      ),
    armazem,
    anotar: async (...lista: Exclusao[]) => {
      for (const exclusao of lista) await registrarExclusao(armazem, exclusao, agora());
    },
    enviar: () =>
      enviarArquivo(cenario.servico(origem.base), drive, {
        email: "a@exemplo.invalid",
        conteudo: pdf("arquivo sintético"),
      }),
    copiar: () =>
      copiar({
        armazem,
        agora,
        origem: origem.servidor,
        armazenamento: drive,
        oficina: cenario.servidor(cenario.baseNova()),
      }),
    voltar: async () => {
      const base = cenario.baseNova();
      const armazenamento = criarArmazenamentoSimulado();
      await restaurar({ armazem, armazenamento, agora, destino: cenario.servidor(base) });
      return {
        armazenamento,
        sql: <T = Record<string, unknown>>(comando: string, valores: unknown[] = []) =>
          cenario.sql<T>(base, comando, valores),
      };
    },
  };
}

function registro(table: string, owner_id: string, id: string, version = "1"): Exclusao {
  return { kind: "record", table, owner_id, id, version };
}

async function drive(m: Awaited<ReturnType<typeof montagem>>) {
  const pasta = randomUUID();
  const { objeto } = await m.enviar();
  const filhoB = randomUUID();
  await m.sql(
    `INSERT INTO drive_entries (owner_id, id, parent_id, object_id, name, origin, version, modified_at, channel)
    VALUES ($1, $3, NULL, NULL, 'Pasta de A', NULL, 1, now(), 'web'),
           ($2, $3, NULL, NULL, 'Pasta de B', NULL, 1, now(), 'web'),
           ($1, $4, $3, $4, 'Arquivo de A', 'envio', 3, now(), 'web'),
           ($2, $5, $3, NULL, 'Subpasta de B', NULL, 1, now(), 'web')`,
    [m.a, m.b, pasta, objeto, filhoB],
  );
  const [original] = await m.sql<{ key: string; version: string }>(
    "SELECT current_key AS key, version::text FROM stored_objects WHERE owner_id = $1 AND id = $2",
    [m.a, objeto],
  );
  if (!original) throw new Error("Arquivo sintético ausente.");
  return {
    pasta,
    objeto,
    filhoB,
    chave: original.key,
    excluirPasta: registro("drive_entries", m.a, pasta),
    excluirEntrada: registro("drive_entries", m.a, objeto, "3"),
    excluirArquivo: registro("stored_objects", m.a, objeto, original.version),
  };
}

it.each(["pasta", "pasta e arquivo", "pasta, entrada e arquivo"])(
  "reaplica %s e solta somente os filhos que ficaram",
  async (caso) => {
    const m = await montagem();
    const d = await drive(m);
    await m.copiar();
    const lista = [d.excluirPasta];
    if (caso === "pasta, entrada e arquivo") lista.push(d.excluirEntrada);
    if (caso !== "pasta") lista.push(d.excluirArquivo);
    await m.anotar(...lista);

    const { sql, armazenamento } = await m.voltar();

    expect(
      await sql("SELECT id FROM drive_entries WHERE owner_id = $1 AND id = $2", [m.a, d.pasta]),
    ).toEqual([]);
    const filha = await sql("SELECT parent_id FROM drive_entries WHERE owner_id = $1 AND id = $2", [
      m.a,
      d.objeto,
    ]);
    expect(filha).toEqual(caso === "pasta" ? [{ parent_id: null }] : []);
    expect(await armazenamento.listar()).toEqual(caso === "pasta" ? [d.chave] : []);
    expect(
      await sql("SELECT parent_id FROM drive_entries WHERE owner_id = $1 AND id = $2", [
        m.b,
        d.filhoB,
      ]),
    ).toEqual([{ parent_id: d.pasta }]);
  },
);

it("aplica a exclusão do livro anotada antes da leitura dependente", async () => {
  const m = await montagem();
  const livro = randomUUID();
  const leitura = randomUUID();
  const vinculo = randomUUID();
  const nota = randomUUID();
  for (const dono of [m.a, m.b]) {
    await m.sql(
      `INSERT INTO works (owner_id, id, version, kind, title, page_count, created_at, changed_at, changed_channel)
       VALUES ($1, $2, 3, 'book', 'Livro sintético', 30, now(), now(), 'web')`,
      [dono, livro],
    );
    await m.sql(
      `INSERT INTO progress_entries
         (owner_id, id, version, work_id, page_limit, page, read_on, created_at, changed_at, changed_channel)
       VALUES ($1, $2, 5, $3, 30, 10, CURRENT_DATE, now(), now(), 'web')`,
      [dono, leitura, livro],
    );
    await m.sql(
      `INSERT INTO work_notes
         (owner_id, id, version, work_id, note_id, created_at, changed_at, changed_channel)
       VALUES ($1, $2, 2, $3, $4, now(), now(), 'web')`,
      [dono, vinculo, livro, nota],
    );
  }
  await m.copiar();
  await m.anotar(
    registro("works", m.a, livro, "3"),
    registro("progress_entries", m.a, leitura, "5"),
    registro("work_notes", m.a, vinculo, "2"),
  );

  const { sql } = await m.voltar();
  expect(await sql("SELECT owner_id FROM works WHERE id = $1", [livro])).toEqual([
    { owner_id: m.b },
  ]);
  expect(await sql("SELECT owner_id FROM progress_entries WHERE id = $1", [leitura])).toEqual([
    { owner_id: m.b },
  ]);
  expect(await sql("SELECT owner_id FROM work_notes WHERE id = $1", [vinculo])).toEqual([
    { owner_id: m.b },
  ]);
});

it("anota as versões do arquivo e da entrada sem deixar bytes fora da fila", async () => {
  const m = await montagem();
  const d = await drive(m);
  await m.copiar();
  await m.anotar(d.excluirArquivo, d.excluirEntrada);
  expect(lerExclusoes(m.armazem).exclusoes).toEqual([d.excluirArquivo, d.excluirEntrada]);

  const { sql, armazenamento } = await m.voltar();
  expect(
    await sql("SELECT id FROM drive_entries WHERE owner_id = $1 AND id = $2", [m.a, d.objeto]),
  ).toEqual([]);
  expect(
    await sql("SELECT id FROM stored_objects WHERE owner_id = $1 AND id = $2", [m.a, d.objeto]),
  ).toEqual([]);
  expect(await armazenamento.listar()).toEqual([]);
  expect(
    await sql("SELECT storage_key FROM storage_private.removal_queue WHERE storage_key = $1", [
      d.chave,
    ]),
  ).toEqual([{ storage_key: d.chave }]);
});

it("apaga filhos do calendário excluído, preserva outra conta e versão mais nova", async () => {
  const m = await montagem();
  const conexao = randomUUID();
  const calendario = randomUUID();
  const recente = randomUUID();
  for (const dono of [m.a, m.b]) {
    await m.sql(
      `INSERT INTO connections (owner_id, id, service, external_id, label, connected_at, changed_at, changed_channel)
      VALUES ($1, $2, 'google', 'conta-sintetica', 'Conta sintética', now(), now(), 'web')`,
      [dono, conexao],
    );
    await m.sql(
      `INSERT INTO google_calendars (owner_id, id, connection_id, external_id, name, version, changed_at, changed_channel)
      VALUES ($1, $2, $4, 'calendario', 'Sintético', 1, now(), 'web'),
             ($1, $3, $4, 'recente', 'Sintético recente', 3, now(), 'web')`,
      [dono, calendario, recente, conexao],
    );
    await m.sql(
      `INSERT INTO google_events (owner_id, id, calendar_id, external_id, title, start_day, end_day, changed_at)
      SELECT owner_id, gen_random_uuid(), id, 'evento', 'Sintético', '2026-03-16', '2026-03-17', now()
      FROM google_calendars WHERE owner_id = $1`,
      [dono],
    );
    await m.sql(
      `INSERT INTO google_event_loads (owner_id, calendar_id, generation, connection_generation, full_reload, since_at, page_token, payload, started_at)
      SELECT owner_id, id, gen_random_uuid(), 1, true, now(), 'pagina', '[]'::jsonb, now()
      FROM google_calendars WHERE owner_id = $1`,
      [dono],
    );
  }
  await m.copiar();
  await m.anotar(
    registro("google_calendars", m.a, calendario),
    registro("google_calendars", m.a, recente),
  );
  const { sql } = await m.voltar();
  for (const tabela of ["google_calendars", "google_events", "google_event_loads"]) {
    const coluna = tabela === "google_calendars" ? "id" : "calendar_id";
    expect(
      await sql(`SELECT owner_id FROM ${tabela} WHERE ${coluna} = $1 ORDER BY owner_id`, [
        calendario,
      ]),
    ).toEqual([{ owner_id: m.b }]);
    expect(
      await sql(`SELECT owner_id FROM ${tabela} WHERE ${coluna} = $1 ORDER BY owner_id`, [recente]),
    ).toHaveLength(2);
  }
}, 120_000);

it("não traz de volta a reunião retirada, e poupa o que foi enviado de novo", {
  timeout: VARIAS_VOLTAS,
}, async () => {
  const m = await montagem();
  const sessao = randomUUID();
  const receber = async (documento: string, reenvio: boolean) => {
    await m.sql(
      `INSERT INTO drive_entries (owner_id, id, name, modified_at, channel)
       VALUES ($1, $2, $3, now(), 'timbro')`,
      [m.a, documento, `Reunião sintética ${documento}`],
    );
    await m.sql(
      `INSERT INTO drive_transcripts (owner_id, id, content, stored_size)
       VALUES ($1, $2, '{"utterances": []}', 18)`,
      [m.a, documento],
    );
    await m.sql(
      `INSERT INTO meeting_publications
         (owner_id, id, session_id, client_id, mode, notice_version, authorized_at, document_id,
          digest, after_withdrawal)
       VALUES ($1, $2, $3, 'timbro-sintetico', 'manual', '1', now(), $4,
         decode(repeat('01', 32), 'hex'), $5)`,
      [m.a, randomUUID(), sessao, documento, reenvio],
    );
  };
  const retirado = randomUUID();
  const reenviado = randomUUID();
  const textos = "SELECT id FROM drive_transcripts WHERE owner_id = $1";
  await receber(retirado, false);
  const conversa = randomUUID();
  const proposta = randomUUID();
  for (const dono of [m.a, m.b]) {
    await m.sql(
      `INSERT INTO assistant_conversations
      (owner_id,id,question,state,response,read_transcripts,created_at,changed_at,changed_channel)
      VALUES ($1,$2,'Pergunta sintética','respondida',
        '{"texto":"Resposta sintética","referencias":[],"contagem":null}',ARRAY[$3::uuid],now(),now(),'assistente')`,
      [dono, conversa, retirado],
    );
    await m.sql(
      `INSERT INTO assistant_proposals
      (owner_id,id,origin,action,risk,input,dedupe_key,title,destination,conversation_id,state,created_at,changed_at,changed_channel)
      VALUES ($1,$2,'assistente','tarefas.criar','reversivel','{}','sintetica','Sintética','Tarefas',$3,'pendente',now(),now(),'assistente')`,
      [dono, proposta, conversa],
    );
  }
  // A cópia é de antes da retirada: o texto ainda está nela.
  await m.copiar();
  await m.anotar({ kind: "meeting", owner_id: m.a, session_id: sessao, document_id: retirado });

  const { sql } = await m.voltar();
  expect(await sql(textos, [m.a])).toEqual([]);
  for (const tabela of ["assistant_conversations", "assistant_proposals"]) {
    expect(
      await sql(`SELECT owner_id FROM ${tabela} WHERE id = $1`, [
        tabela === "assistant_conversations" ? conversa : proposta,
      ]),
    ).toEqual([{ owner_id: m.b }]);
  }
  expect(await sql("SELECT id FROM drive_entries WHERE id = $1", [retirado])).toEqual([]);
  expect(
    await sql("SELECT session_id FROM meeting_withdrawals WHERE owner_id = $1", [m.a]),
  ).toEqual([{ session_id: sessao }]);
  expect(
    await sql(
      "SELECT id FROM meeting_publications WHERE session_id = $1 AND withdrawn_at IS NULL",
      [sessao],
    ),
  ).toEqual([]);

  // Uma cópia tirada depois do reenvio não o perde ao reaplicar a retirada antiga.
  await m.sql("UPDATE meeting_publications SET withdrawn_at = now() WHERE session_id = $1", [
    sessao,
  ]);
  await m.sql("DELETE FROM drive_transcripts WHERE id = $1", [retirado]);
  await m.sql("DELETE FROM drive_entries WHERE id = $1", [retirado]);
  await receber(reenviado, true);
  await m.copiar();
  const depois = await m.voltar();
  expect(await depois.sql(textos, [m.a])).toEqual([{ id: reenviado }]);
});

it("não restaura a conversa apagada nem as propostas dela, sem afetar outra conta", async () => {
  const m = await montagem();
  const conversa = randomUUID();
  const proposta = randomUUID();
  for (const dono of [m.a, m.b]) {
    await m.sql(
      `INSERT INTO assistant_conversations (owner_id,id,question,state,response,created_at,changed_at,changed_channel)
       VALUES ($1,$2,'Pergunta sintética','respondida',
         '{"texto":"Resposta sintética","referencias":[],"contagem":null}',now(),now(),'assistente')`,
      [dono, conversa],
    );
    await m.sql(
      `INSERT INTO assistant_proposals (owner_id,id,origin,conversation_id,action,risk,input,dedupe_key,
        title,destination,state,created_at,changed_at,changed_channel)
       VALUES ($1,$2,'assistente',$3,'tarefas.criar','reversivel','{"texto":"sintético"}',
        'sintetico','Tarefa sintética','/tarefas','pendente',now(),now(),'assistente')`,
      [dono, proposta, conversa],
    );
  }
  await m.copiar();
  expect(await m.excluirConversa(conversa)).toBeGreaterThan(1);
  await m.anotar({ kind: "conversation", owner_id: m.a, conversation_id: conversa });
  const { sql } = await m.voltar();
  expect(
    await sql("SELECT owner_id FROM assistant_conversations WHERE id = $1", [conversa]),
  ).toEqual([{ owner_id: m.b }]);
  expect(await sql("SELECT owner_id FROM assistant_proposals WHERE id = $1", [proposta])).toEqual([
    { owner_id: m.b },
  ]);
});
