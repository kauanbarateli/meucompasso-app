import type { Id } from "@app/base/identificadores";
import type { Fuso, Instante } from "@app/base/tempo";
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

type Entrada = { conexao: string; atualizar?: "true" | "false" | undefined };
type Eventos = ReturnType<typeof respostaEventosDoGoogle.parse>;

async function registrarLeitura(
  fontes: FontesDoModulo,
  contexto: Contexto,
  conexao: Id,
  forcar = false,
) {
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
  let consulta = banco
    .selectFrom("google_calendars")
    .select("id")
    .where("owner_id", "=", titular)
    .where("connection_id", "=", conexao)
    .where("visible", "=", true)
    // Falha da origem já tem espera própria; abrir a tela não a antecipa.
    .where("sync_failures", "=", 0);
  if (!forcar)
    consulta = consulta.where((e) =>
      e.or([e("synced_at", "is", null), e("synced_at", "<", em(agora, -15 * 60_000))]),
    );
  const atrasados = await consulta.execute();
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

async function lerEventos(contexto: Contexto, conexao: Id): Promise<Eventos> {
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
      "e.ical_uid",
      "e.attendees",
      "e.attendees_verified",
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
    .where("c.status", "=", "active")
    .where("p.permission", "=", CONSULTAR_EVENTOS)
    .where("p.granted", "=", true)
    .where("p.disabled_at", "is", null)
    .orderBy("e.id")
    .execute();
  return respostaEventosDoGoogle.parse(
    linhas.map((linha) => ({
      ...linha,
      attendees: linha.attendees_verified ? linha.attendees : [],
      attendees_incomplete: linha.attendees_verified ? linha.attendees_incomplete : true,
      meeting_url: linkSeguroDoGoogle(linha.meeting_url as string | null),
      start_at: linha.start_at instanceof Date ? linha.start_at.toISOString() : null,
      end_at: linha.end_at instanceof Date ? linha.end_at.toISOString() : null,
    })),
  );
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
    await registrarLeitura(fontes, contexto, conexao, entrada.atualizar === "true");
    return lerEventos(contexto, conexao);
  },
  carregarSemEfeito: (contexto, entrada) => lerEventos(contexto, entrada.conexao as Id),
  montar: (eventos) => eventos,
});

/**
 * Leitura interna da Agenda. A permissão e a situação da conexão são conferidas junto dos
 * eventos, na mesma transação. Sem a capacidade específica, só saem os intervalos ocupados.
 */
type PontoOcupado = { dia: string | null; instante: string | null; fuso: string | null };
type ProjecaoOcupada = {
  hidden_connections?: readonly string[];
  /**
   * Só para quem devolve horários e nada mais: as linhas vêm inteiras, para separar o dia inteiro
   * e o convite recusado.
   */
  paraOcupacao?: true;
  desde: Instante;
  ate: Instante;
  expandir: (
    serie: { inicio: PontoOcupado; fim: PontoOcupado; regras: readonly string[] },
    janela: { desde: Instante; ate: Instante; fusoDaConta: Fuso },
    opcoes: { excecoes: readonly PontoOcupado[]; limite: number },
  ) => { ocorrencias: readonly { inicio: Instante; fim: Instante }[] };
};

export async function eventosGoogleParaAgenda(contexto: Contexto, projecao: ProjecaoOcupada) {
  const detalhes =
    projecao.paraOcupacao === true || contexto.temCapacidade?.("agenda.detalhes") === true;
  const lidas = await contexto.banco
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
      "e.source_etag",
      "e.organizer_self",
      "e.guests_can_modify",
      "g.is_owner as calendar_is_owner",
      sql<boolean>`EXISTS (SELECT 1 FROM connection_permissions w WHERE w.owner_id=c.owner_id AND w.connection_id=c.id AND w.permission='alterar_eventos' AND w.granted AND w.disabled_at IS NULL)`.as(
        "write_granted",
      ),
      "e.external_id",
      "e.title",
      "e.cancelled",
      "e.ical_uid",
      "e.attendees",
      "e.attendees_verified",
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
      "e.changed_at as event_changed_at",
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
  const ocultas = new Set(projecao.hidden_connections ?? []);
  const linhas = lidas.filter((linha) => !ocultas.has(linha.connection_id as string));
  if (!detalhes) {
    const originais = new Map<string, PontoOcupado[]>();
    const chave = (conexao: unknown, calendario: unknown, serie: unknown) =>
      JSON.stringify([conexao, calendario, serie]);
    for (const linha of linhas) {
      if (
        !linha.series_id ||
        !linha.original_start ||
        typeof linha.original_start !== "object" ||
        Array.isArray(linha.original_start)
      )
        continue;
      const original = linha.original_start as Record<string, unknown>;
      const id = chave(linha.connection_id, linha.calendar_id, linha.series_id);
      const itens = originais.get(id) ?? [];
      itens.push({
        dia: typeof original.date === "string" ? original.date : null,
        instante: typeof original.date_time === "string" ? original.date_time : null,
        fuso: typeof original.time_zone === "string" ? original.time_zone : null,
      });
      originais.set(id, itens);
    }
    const ocupados: { inicio: Instante; fim: Instante }[] = [];
    for (const linha of linhas) {
      if (linha.cancelled) continue;
      const intervalo = projecao.expandir(
        {
          inicio: {
            dia: linha.start_day,
            instante: linha.start_at instanceof Date ? linha.start_at.toISOString() : null,
            fuso: linha.start_zone as string | null,
          },
          fim: {
            dia: linha.end_day,
            instante: linha.end_at instanceof Date ? linha.end_at.toISOString() : null,
            fuso: linha.end_zone as string | null,
          },
          regras: linha.recurrence as string[],
        },
        { desde: projecao.desde, ate: projecao.ate, fusoDaConta: contexto.fuso },
        {
          excecoes:
            originais.get(chave(linha.connection_id, linha.calendar_id, linha.external_id)) ?? [],
          limite: 501,
        },
      );
      ocupados.push(...intervalo.ocorrencias);
    }
    ocupados.sort((a, b) => a.inicio.localeCompare(b.inicio) || a.fim.localeCompare(b.fim));
    const uniao: { inicio: Instante; fim: Instante }[] = [];
    for (const atual of ocupados) {
      const ultimo = uniao.at(-1);
      if (ultimo && atual.inicio <= ultimo.fim) {
        if (atual.fim > ultimo.fim) ultimo.fim = atual.fim;
      } else uniao.push({ ...atual });
    }
    return uniao.map(({ inicio, fim }) => ({
      busy: true as const,
      start_day: null,
      start_at: inicio,
      start_zone: null,
      end_day: null,
      end_at: fim,
      end_zone: null,
    }));
  }
  return linhas.map((linha) => {
    const intervalo = {
      start_day: linha.start_day,
      start_at: linha.start_at instanceof Date ? linha.start_at.toISOString() : null,
      start_zone: linha.start_zone,
      end_day: linha.end_day,
      end_at: linha.end_at instanceof Date ? linha.end_at.toISOString() : null,
      end_zone: linha.end_zone,
    };
    const evento = respostaEventosDoGoogle.element.parse({
      ...linha,
      ...intervalo,
      attendees: linha.attendees_verified ? linha.attendees : [],
      attendees_incomplete: linha.attendees_verified ? linha.attendees_incomplete : true,
      meeting_url: linkSeguroDoGoogle(linha.meeting_url as string | null),
    });
    return {
      busy: false as const,
      ...evento,
      source_etag: linha.source_etag as string | null,
      organizer_self: linha.organizer_self === true,
      guests_can_modify: linha.guests_can_modify === true,
      calendar_is_owner: linha.calendar_is_owner === true,
      write_granted: linha.write_granted === true,
      event_changed_at: (linha.event_changed_at as Date).toISOString(),
      connection_id: linha.connection_id as string,
      connection_label: linha.connection_label as string,
    };
  });
}

/** Metadados de contas para o filtro; uma sessão limitada não recebe nomes nem identidades. */
export async function contasGoogleParaAgenda(contexto: Contexto) {
  if (contexto.temCapacidade?.("agenda.detalhes") !== true) return [];
  const { banco, titular } = contexto;
  const contas = await banco
    .selectFrom("connections as c")
    .innerJoin("connection_permissions as p", (j) =>
      j.onRef("p.owner_id", "=", "c.owner_id").onRef("p.connection_id", "=", "c.id"),
    )
    .select(["c.id", "c.label", "c.status", "c.reason", "c.needs_since"])
    .where("c.owner_id", "=", titular)
    .where("c.service", "=", "google")
    .where("c.status", "!=", "disconnected")
    .where("p.permission", "=", CONSULTAR_EVENTOS)
    .where("p.disabled_at", "is", null)
    .where((e) => e.or([e("p.granted", "=", true), e("c.status", "=", "needs_reconnect")]))
    .orderBy("c.id")
    .execute();
  const calendarios = await banco
    .selectFrom("google_calendars")
    .select(["connection_id", "synced_at", "sync_failures", "changed_at"])
    .where("owner_id", "=", titular)
    .where("visible", "=", true)
    .execute();
  return contas.map((conta) => {
    const seus = calendarios.filter((calendario) => calendario.connection_id === conta.id);
    const datas = seus.map((calendario) =>
      calendario.synced_at instanceof Date ? calendario.synced_at : null,
    );
    const atualizada =
      datas.length && datas.every((data) => data !== null)
        ? new Date(Math.min(...datas.map((data) => (data as Date).getTime()))).toISOString()
        : null;
    const falhas = seus.filter((calendario) => Number(calendario.sync_failures) > 0);
    const atrasada = falhas.length
      ? new Date(
          Math.min(
            ...falhas.map((calendario) =>
              ((calendario.synced_at ?? calendario.changed_at) as Date).getTime(),
            ),
          ),
        ).toISOString()
      : null;
    return {
      id: conta.id as string,
      label: conta.label as string,
      status: conta.status as "active" | "needs_reconnect",
      reason: conta.reason as string | null,
      updated_at: atualizada,
      delayed_since: atrasada,
    };
  });
}
