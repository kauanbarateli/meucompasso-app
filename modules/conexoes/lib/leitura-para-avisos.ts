/**
 * O que os avisos de compromisso precisam ler dos calendários: só de conta ativa, com a permissão
 * de eventos ligada e calendário visível. Roda no trabalho, sem pedido da pessoa: nada daqui sai
 * do servidor sem a consulta conferir a capacidade de quem pede.
 */
import type { Contexto } from "@app/servidor/modulo";
import { sql } from "kysely";
import { CONSULTAR_EVENTOS } from "./google-constantes.ts";

const DIA = 86_400_000;
const texto = (momento: unknown) => (momento instanceof Date ? momento.toISOString() : null);

function acessiveis({ banco, titular }: Contexto) {
  return banco
    .selectFrom("google_calendars as g")
    .innerJoin("connections as c", (juntar) =>
      juntar.onRef("c.owner_id", "=", "g.owner_id").onRef("c.id", "=", "g.connection_id"),
    )
    .innerJoin("connection_permissions as p", (juntar) =>
      juntar.onRef("p.owner_id", "=", "c.owner_id").onRef("p.connection_id", "=", "c.id"),
    )
    .where("g.owner_id", "=", titular)
    .where("c.status", "=", "active")
    .where("p.permission", "=", CONSULTAR_EVENTOS)
    .where("p.granted", "=", true)
    .where("p.disabled_at", "is", null);
}

/**
 * As séries inteiras, com a regra, e os avulsos e as instâncias que caem no intervalo, pelo começo
 * ou pelo começo original. A folga de um dia cobre instante gravado sem diferença de fuso.
 */
export async function eventosGoogleDoIntervalo(contexto: Contexto, desde: string, ate: string) {
  return eventosDoIntervalo(contexto, desde, ate);
}

/** A montagem só usa esta leitura depois de conferir a regra específica de envio da conta. */
export async function eventosGoogleDoCalendarioParaTranscricao(
  contexto: Contexto,
  calendario: string,
  desde: string,
  ate: string,
) {
  return eventosDoIntervalo(contexto, desde, ate, calendario);
}

async function eventosDoIntervalo(
  contexto: Contexto,
  desde: string,
  ate: string,
  calendario?: string,
) {
  const de = new Date(Date.parse(desde) - DIA);
  const a = new Date(Date.parse(ate) + DIA);
  const calendarios = acessiveis(contexto);
  const selecionados = calendario
    ? calendarios.where("g.id", "=", calendario)
    : calendarios.where("g.visible", "=", true);
  const linhas = await selecionados
    .innerJoin("google_events as e", (juntar) =>
      juntar.onRef("e.owner_id", "=", "g.owner_id").onRef("e.calendar_id", "=", "g.id"),
    )
    .select([
      "c.id as connection_id",
      "e.calendar_id",
      "e.external_id",
      "e.ical_uid",
      "e.title",
      "e.cancelled",
      "e.self_response",
      sql<string | null>`e.start_day::text`.as("start_day"),
      "e.start_at",
      "e.start_zone",
      sql<string | null>`e.end_day::text`.as("end_day"),
      "e.end_at",
      "e.end_zone",
      "e.series_id",
      "e.original_start",
      "e.recurrence",
      "e.changed_at",
    ])
    .where(
      sql<boolean>`(cardinality(e.recurrence) > 0
        OR (e.start_at <= ${a} AND e.end_at >= ${de})
        OR (e.start_at >= ${de} AND e.start_at <= ${a})
        OR (e.series_id IS NOT NULL
          AND (e.original_start->>'date_time')::timestamptz BETWEEN ${de} AND ${a}))`,
    )
    .orderBy("e.id")
    .execute();
  return linhas.map((linha) => {
    const original = linha.original_start as {
      date: string | null;
      date_time: string | null;
      time_zone: string | null;
    } | null;
    return {
      conexao: linha.connection_id as string,
      calendario: linha.calendar_id as string,
      externo: linha.external_id as string,
      identificadorDaReuniao: linha.ical_uid as string | null,
      titulo: linha.title as string | null,
      cancelado: linha.cancelled as boolean,
      resposta: linha.self_response as string | null,
      inicio: {
        dia: linha.start_day,
        instante: texto(linha.start_at),
        fuso: linha.start_zone as string | null,
      },
      fim: {
        dia: linha.end_day,
        instante: texto(linha.end_at),
        fuso: linha.end_zone as string | null,
      },
      serie: linha.series_id as string | null,
      original: original && {
        dia: original.date,
        instante: original.date_time,
        fuso: original.time_zone,
      },
      regras: (linha.recurrence ?? []) as string[],
      mudadoEm: texto(linha.changed_at) ?? "",
    };
  });
}

/** A atualização mais antiga entre os calendários lidos. Nula sem calendário conectado. */
export async function calendariosGoogleLidos(contexto: Contexto) {
  const linhas = await acessiveis(contexto)
    .where("g.visible", "=", true)
    .select("g.synced_at")
    .execute();
  const lidos = linhas.flatMap(({ synced_at }) => texto(synced_at) ?? []);
  return { conectados: linhas.length, atualizadoEm: lidos.sort()[0] ?? null };
}

/** Calendários da conta com permissão de eventos, sem depender da escolha de exibição. */
export async function calendariosParaTranscricao(contexto: Contexto) {
  return acessiveis(contexto)
    .select(["g.id", "g.name"])
    .where("g.name", "is not", null)
    .orderBy("g.name")
    .orderBy("g.id")
    .execute();
}

/** Não devolve nome nem conteúdo de calendário de outra conta. */
export async function calendarioPodeFornecerTranscricao(contexto: Contexto, id: string) {
  const linha = await acessiveis(contexto)
    .select("g.id")
    .where("g.id", "=", id)
    .where("g.name", "is not", null)
    .executeTakeFirst();
  return linha !== undefined;
}

/** Mantém calendário, conexão e permissão estáveis até concluir a publicação. */
export async function travarCalendarioParaTranscricao(contexto: Contexto, id: string) {
  const linha = await acessiveis(contexto)
    .select("g.id")
    .where("g.id", "=", id)
    .where("g.name", "is not", null)
    .forShare(["g", "c", "p"])
    .executeTakeFirst();
  return linha !== undefined;
}
