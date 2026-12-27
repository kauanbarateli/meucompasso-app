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
        start_at: linha.start_at instanceof Date ? linha.start_at.toISOString() : null,
        end_at: linha.end_at instanceof Date ? linha.end_at.toISOString() : null,
      })),
    );
  },
  montar: (eventos) => eventos,
});
