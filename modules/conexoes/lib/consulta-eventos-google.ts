import type { Id } from "@app/base/identificadores";
import type { Consulta, Contexto } from "@app/servidor/modulo";
import { sql } from "kysely";
import { pedidoDeEventosDoGoogle, respostaEventosDoGoogle } from "../contrato.ts";
import { geracaoDoConteudo } from "./conteudo.ts";
import { planejarEventos, SINCRONIZAR_EVENTOS } from "./eventos-google.ts";
import { em, travarTrabalhos } from "./fila.ts";
import type { FontesDoModulo } from "./fontes.ts";
import { CONSULTAR_EVENTOS } from "./google-constantes.ts";
import { travarContas } from "./linhas.ts";
import { linkSeguroDoGoogle } from "./link-google.ts";

type Entrada = { conexao: string };
type Eventos = ReturnType<typeof respostaEventosDoGoogle.parse>;

async function registrarLeitura(fontes: FontesDoModulo, contexto: Contexto, conexao: Id) {
  const { banco, titular, agora } = contexto;
  await banco
    .updateTable("connections")
    .set({ events_read_at: agora })
    .where("owner_id", "=", titular)
    .where("id", "=", conexao)
    .where((e) =>
      e.or([e("events_read_at", "is", null), e("events_read_at", "<=", em(agora, -10 * 60_000))]),
    )
    .execute();
  const atrasados = await banco
    .selectFrom("google_calendars")
    .select("id")
    .where("owner_id", "=", titular)
    .where("connection_id", "=", conexao)
    .where("visible", "=", true)
    // Falha da origem já tem espera própria; abrir a tela não a antecipa.
    .where("sync_failures", "=", 0)
    .where((e) => e.or([e("synced_at", "is", null), e("synced_at", "<", em(agora, -15 * 60_000))]))
    .execute();
  for (const calendario of atrasados) {
    const id = calendario.id as Id;
    await banco
      .updateTable("jobs")
      .set({ run_at: agora })
      .where("owner_id", "=", titular)
      .where("kind", "=", "conexoes")
      .where("entity_type", "=", SINCRONIZAR_EVENTOS)
      .where("connection_id", "=", id)
      .where("status", "=", "pending")
      // Pedido em repetição depois de um erro também tem a espera dele.
      .where("attempts", "=", 0)
      .where("run_at", ">", agora)
      .execute();
    await planejarEventos(fontes, contexto, id);
  }
}

export const consultaDeEventosDoGoogle = (fontes: FontesDoModulo): Consulta<Entrada, Eventos> => ({
  soNoAplicativo: true,
  capacidadeDoAplicativo: "agenda.detalhes",
  entrada: pedidoDeEventosDoGoogle,
  async carregar(contexto, entrada) {
    const conexao = entrada.conexao as Id;
    await travarContas(contexto);
    await travarTrabalhos(contexto, conexao);
    if ((await geracaoDoConteudo(contexto, { conexao, permissao: CONSULTAR_EVENTOS })) === null)
      return [];
    await registrarLeitura(fontes, contexto, conexao);
    const linhas = await contexto.banco
      .selectFrom("google_events as e")
      .innerJoin("google_calendars as g", (juntar) =>
        juntar.onRef("g.owner_id", "=", "e.owner_id").onRef("g.id", "=", "e.calendar_id"),
      )
      .select([
        "e.id",
        "e.calendar_id",
        "e.external_id",
        "e.title",
        "e.ical_uid",
        "e.attendees",
        "e.attendees_incomplete",
        "e.self_response",
        "e.location",
        "e.meeting_url",
        "e.cancelled",
        sql<string | null>`e.start_day::text`.as("start_day"),
        "e.start_at",
        "e.start_zone",
        sql<string | null>`e.end_day::text`.as("end_day"),
        "e.end_at",
        "e.end_zone",
        "e.series_id",
        "e.original_start",
        "e.recurrence",
      ])
      .where("e.owner_id", "=", contexto.titular)
      .where("g.connection_id", "=", conexao)
      .where("g.visible", "=", true)
      .orderBy("e.id")
      .execute();
    return respostaEventosDoGoogle.parse(
      linhas.map((linha) => ({
        ...linha,
        meeting_url: linkSeguroDoGoogle(linha.meeting_url as string | null),
        start_at: linha.start_at instanceof Date ? linha.start_at.toISOString() : null,
        end_at: linha.end_at instanceof Date ? linha.end_at.toISOString() : null,
      })),
    );
  },
  montar: (eventos) => eventos,
});

/**
 * Leitura interna da Agenda. A permissão e a situação da conexão são conferidas junto dos
 * eventos, na mesma transação. Sem a capacidade específica, só saem os intervalos ocupados.
 */
export async function eventosGoogleParaAgenda(contexto: Contexto) {
  const detalhes = contexto.temCapacidade?.("agenda.detalhes") === true;
  const linhas = await contexto.banco
    .selectFrom("google_events as e")
    .innerJoin("google_calendars as g", (juntar) =>
      juntar.onRef("g.owner_id", "=", "e.owner_id").onRef("g.id", "=", "e.calendar_id"),
    )
    .innerJoin("connections as c", (juntar) =>
      juntar.onRef("c.owner_id", "=", "g.owner_id").onRef("c.id", "=", "g.connection_id"),
    )
    .innerJoin("connection_permissions as p", (juntar) =>
      juntar.onRef("p.owner_id", "=", "c.owner_id").onRef("p.connection_id", "=", "c.id"),
    )
    .select([
      "e.id",
      "e.calendar_id",
      "e.external_id",
      "e.title",
      "e.cancelled",
      "e.ical_uid",
      "e.attendees",
      "e.attendees_incomplete",
      "e.self_response",
      "e.location",
      "e.meeting_url",
      sql<string | null>`e.start_day::text`.as("start_day"),
      "e.start_at",
      "e.start_zone",
      sql<string | null>`e.end_day::text`.as("end_day"),
      "e.end_at",
      "e.end_zone",
      "e.series_id",
      "e.original_start",
      "e.recurrence",
      "c.id as connection_id",
      "c.label as connection_label",
    ])
    .where("e.owner_id", "=", contexto.titular)
    .where("g.visible", "=", true)
    .where("c.status", "=", "active")
    .where("p.permission", "=", CONSULTAR_EVENTOS)
    .where("p.granted", "=", true)
    .where("p.disabled_at", "is", null)
    .orderBy("e.id")
    .execute();
  return linhas.map((linha) => {
    const intervalo = {
      start_day: linha.start_day,
      start_at: linha.start_at instanceof Date ? linha.start_at.toISOString() : null,
      start_zone: linha.start_zone,
      end_day: linha.end_day,
      end_at: linha.end_at instanceof Date ? linha.end_at.toISOString() : null,
      end_zone: linha.end_zone,
    };
    if (!detalhes) return { busy: true as const, ...intervalo };
    const evento = respostaEventosDoGoogle.element.parse({
      ...linha,
      ...intervalo,
      meeting_url: linkSeguroDoGoogle(linha.meeting_url as string | null),
    });
    return {
      busy: false as const,
      ...evento,
      connection_id: linha.connection_id as string,
      connection_label: linha.connection_label as string,
    };
  });
}
