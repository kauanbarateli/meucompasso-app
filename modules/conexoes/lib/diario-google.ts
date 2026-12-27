/**
 * Os eventos do Google vão à cópia do Mac, e a cópia só muda pelo diário: quem grava ou apaga um
 * evento o conta aqui. O contador da conta é travado antes das linhas, na ordem de todo comando.
 */
import type { Id } from "@app/base/identificadores";
import { anotarNoDiario, type Contexto, travarContadorDeMudancas } from "@app/servidor/modulo";
import { type RawBuilder, sql } from "kysely";
import type { NaConta } from "./linhas.ts";

/** O tipo do evento no diário e na cópia do Mac. */
export const EVENTO_NA_COPIA = "evento_google";

export const travarDiario = (contexto: NaConta) =>
  travarContadorDeMudancas(contexto as unknown as Contexto);

export const anotarEventos = (
  contexto: NaConta,
  linhas: readonly { id: unknown; version: unknown }[],
) =>
  anotarNoDiario(
    contexto as unknown as Contexto,
    linhas.map(({ id, version }) => ({
      tipo: EVENTO_NA_COPIA,
      id: id as Id,
      versao: Number(version),
    })),
  );

/** Apaga os eventos que a condição escolhe, na tabela chamada `e`, e conta cada saída. */
export async function apagarEventos(contexto: NaConta, onde: RawBuilder<unknown>) {
  await travarDiario(contexto);
  const saidos = await sql<{ id: string; version: number }>`
    DELETE FROM google_events e WHERE e.owner_id=${contexto.titular}::uuid AND (${onde})
    RETURNING e.id, e.version`.execute(contexto.banco);
  await anotarEventos(contexto, saidos.rows);
  return saidos.rows.length;
}

export const eventosDosCalendarios = (contexto: NaConta, conexao: string) =>
  sql`e.calendar_id IN (SELECT id FROM google_calendars
    WHERE owner_id=${contexto.titular}::uuid AND connection_id=${conexao}::uuid)`;

/**
 * A referência a um arquivo sobrevive à conexão, sem ela. Solta aqui, antes de a conexão sair,
 * porque o banco soltaria sozinho e a cópia não saberia.
 */
export async function soltarArquivosDoGoogle(contexto: NaConta, conexao: string) {
  await travarDiario(contexto);
  const soltos = await sql<{ id: string; version: number }>`
    UPDATE google_drive_items SET connection_id = NULL, version = version + 1,
      changed_at = ${contexto.agora}, changed_channel = 'trabalho'
    WHERE owner_id = ${contexto.titular}::uuid AND connection_id = ${conexao}::uuid
    RETURNING id, version`.execute(contexto.banco);
  await anotarNoDiario(
    contexto as unknown as Contexto,
    soltos.rows.map(({ id, version }) => ({
      tipo: "arquivoGoogle",
      id: id as Id,
      versao: Number(version),
    })),
  );
}
