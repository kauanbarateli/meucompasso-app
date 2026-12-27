/** A origem de um evento é conferida na mesma leitura que verifica titular e conexão. */
import type { Id } from "@app/base/identificadores";
import type { Contexto } from "@app/servidor/modulo";
import { sql } from "kysely";

export interface EventoGoogleParaAlteracao {
  id: Id;
  calendario: Id;
  calendarioExterno: string;
  nomeDoCalendario: string;
  externo: string;
  conexao: Id;
  conta: string;
  titulo: string;
  etag: string | null;
  agendaPropria: boolean;
  organiza: boolean;
  convidadosPodemMudar: boolean;
  podeEscrever: boolean;
  serie: string | null;
  recorrencia: readonly string[];
  convidadosIncompletos: boolean;
}

export async function eventoGoogleParaAlteracao(
  contexto: Contexto,
  evento: Id,
): Promise<EventoGoogleParaAlteracao | null> {
  const linhas = await sql<{
    id: Id;
    calendar_id: Id;
    calendar_external: string;
    calendar_name: string | null;
    external_id: string;
    connection_id: Id;
    connection_label: string;
    title: string | null;
    source_etag: string | null;
    is_owner: boolean;
    organizer_self: boolean;
    guests_can_modify: boolean;
    pode_escrever: boolean;
    series_id: string | null;
    recurrence: string[];
    attendees_incomplete: boolean;
  }>`SELECT e.id, g.id AS calendar_id, g.external_id AS calendar_external, g.name AS calendar_name,
      e.external_id, c.id AS connection_id, c.label AS connection_label, e.title, e.source_etag,
      g.is_owner, e.organizer_self, e.guests_can_modify, e.series_id, e.recurrence, e.attendees_incomplete,
      EXISTS (SELECT 1 FROM connection_permissions w WHERE w.owner_id=c.owner_id AND w.connection_id=c.id
        AND w.permission='alterar_eventos' AND w.granted AND w.disabled_at IS NULL) AS pode_escrever
    FROM google_events e JOIN google_calendars g ON g.owner_id=e.owner_id AND g.id=e.calendar_id
    JOIN connections c ON c.owner_id=g.owner_id AND c.id=g.connection_id
    JOIN connection_permissions p ON p.owner_id=c.owner_id AND p.connection_id=c.id
    WHERE e.owner_id=${contexto.titular}::uuid AND e.id=${evento}::uuid AND NOT e.cancelled
      AND g.visible AND c.status='active' AND p.permission='consultar_eventos' AND p.granted AND p.disabled_at IS NULL`.execute(
    contexto.banco,
  );
  const linha = linhas.rows[0];
  if (!linha) return null;
  return {
    id: linha.id,
    calendario: linha.calendar_id,
    calendarioExterno: linha.calendar_external,
    nomeDoCalendario: linha.calendar_name ?? "Agenda",
    externo: linha.external_id,
    conexao: linha.connection_id,
    conta: linha.connection_label,
    titulo: linha.title ?? "Sem título",
    etag: linha.source_etag,
    agendaPropria: linha.is_owner,
    organiza: linha.organizer_self,
    convidadosPodemMudar: linha.guests_can_modify,
    podeEscrever: linha.pode_escrever,
    serie: linha.series_id,
    recorrencia: linha.recurrence,
    convidadosIncompletos: linha.attendees_incomplete,
  };
}

/** Somente calendários próprios e visíveis da pessoa, com a permissão atual de escrita. */
export async function agendasGoogleParaCriacao(contexto: Contexto) {
  const linhas = await sql<{
    id: Id;
    conexao: Id;
    calendario_externo: string;
    calendario: string | null;
    conta: string;
    pode_escrever: boolean;
  }>`SELECT g.id, c.id AS conexao, g.external_id AS calendario_externo, g.name AS calendario,
      c.label AS conta,
      EXISTS (SELECT 1 FROM connection_permissions w WHERE w.owner_id=c.owner_id AND w.connection_id=c.id
        AND w.permission='alterar_eventos' AND w.granted AND w.disabled_at IS NULL) AS pode_escrever
    FROM google_calendars g JOIN connections c ON c.owner_id=g.owner_id AND c.id=g.connection_id
    JOIN connection_permissions p ON p.owner_id=c.owner_id AND p.connection_id=c.id
    WHERE g.owner_id=${contexto.titular}::uuid AND g.visible AND g.is_owner AND c.status='active'
      AND p.permission='consultar_eventos' AND p.granted AND p.disabled_at IS NULL
    ORDER BY c.label, g.name, g.id`.execute(contexto.banco);
  return linhas.rows.map((linha) => ({
    id: linha.id,
    conexao: linha.conexao,
    externo: linha.calendario_externo,
    calendario: linha.calendario ?? "Agenda",
    conta: linha.conta,
    podeEscrever: linha.pode_escrever,
  }));
}
