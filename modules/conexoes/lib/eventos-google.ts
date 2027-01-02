import type { Id } from "@app/base/identificadores";
import { diaCivil, fuso, instante, instanteDaParede } from "@app/base/tempo";
import { CredencialRejeitadaPeloGoogle } from "@app/conectores/google/calendarios";
import type { EventoDoGoogle } from "@app/conectores/google/eventos";
import { agendar, type Contexto, type Ler } from "@app/servidor/modulo";
import { sql } from "kysely";
import { z } from "zod";
import { aceitaResultado } from "../dominio.ts";
import { geracaoDoConteudo } from "./conteudo.ts";
import { anotarEventos, apagarEventos, travarDiario } from "./diario-google.ts";
import { em } from "./fila.ts";
import type { FontesDoModulo } from "./fontes.ts";
import { CONSULTAR_EVENTOS, GOOGLE } from "./google-constantes.ts";
import { inicioDaJanela, intervaloDeConferencia } from "./janela-google.ts";
import { lerConexao } from "./linhas.ts";
import { linkSeguroDoGoogle } from "./link-google.ts";
import { chamar, lerCredencial } from "./provedor.ts";

export const SINCRONIZAR_EVENTOS = "sincronizarEventosDoGoogle";
const MINUTO_MS = 60_000;
const ESPERAS = [1, 5, 15, 30, 60, 180, 360] as const;

export async function manterEventos(
  fontes: FontesDoModulo,
  contexto: Contexto,
  id: Id,
  visivel: unknown,
) {
  return visivel === true || (await fontes.precisaDeEventos?.(contexto, id)) === true;
}

export async function planejarEventos(
  fontes: FontesDoModulo,
  contexto: Contexto,
  calendario: Id,
  para = contexto.agora,
) {
  const { banco, titular } = contexto;
  if (!fontes.provedores.get(GOOGLE)?.listarEventos) return;
  const linha = await banco
    .selectFrom("google_calendars")
    .select(["connection_id", "visible"])
    .where("owner_id", "=", titular)
    .where("id", "=", calendario)
    .executeTakeFirst();
  if (
    !linha ||
    !(await manterEventos(fontes, contexto, calendario, linha.visible)) ||
    (await geracaoDoConteudo(contexto, {
      conexao: linha.connection_id as Id,
      permissao: CONSULTAR_EVENTOS,
    })) === null
  )
    return;
  const vivo = await banco
    .selectFrom("jobs")
    .select("id")
    .where("owner_id", "=", titular)
    .where("kind", "=", "conexoes")
    .where("entity_type", "=", SINCRONIZAR_EVENTOS)
    .where("connection_id", "=", calendario)
    .where("status", "in", ["pending", "running"])
    .executeTakeFirst();
  if (!vivo)
    await agendar(contexto, {
      id: fontes.ids.novo(),
      modulo: "conexoes",
      tipo: SINCRONIZAR_EVENTOS,
      entidade: calendario,
      conta: calendario,
      para,
    });
}

export function cancelarEventos({ banco, titular, agora }: Contexto, calendario: Id) {
  return banco
    .updateTable("jobs")
    .set((e) => ({
      status: "canceled",
      finished_at: agora,
      lease_until: null,
      version: e("version", "+", 1),
    }))
    .where("owner_id", "=", titular)
    .where("kind", "=", "conexoes")
    .where("entity_type", "=", SINCRONIZAR_EVENTOS)
    .where("connection_id", "=", calendario)
    .where("status", "in", ["pending", "running"])
    .execute();
}

const esquecerCarga = ({ banco, titular }: Contexto, calendario: Id) =>
  sql`DELETE FROM google_event_loads WHERE owner_id=${titular}::uuid AND calendar_id=${calendario}::uuid`.execute(
    banco,
  );

/**
 * A fila desistiu do pedido, por erro que não é resposta do Google. O calendário não para de vez:
 * conta a falha, mostra o atraso e volta depois da espera dele.
 */
export async function desistirDosEventos(fontes: FontesDoModulo, contexto: Contexto, id: Id) {
  const { banco, titular, agora } = contexto;
  const calendario = await banco
    .selectFrom("google_calendars")
    .select("visible")
    .where("owner_id", "=", titular)
    .where("id", "=", id)
    .executeTakeFirst();
  if (!calendario || !(await manterEventos(fontes, contexto, id, calendario.visible))) return;
  const linha = await banco
    .updateTable("google_calendars")
    .set({ sync_failures: sql<number>`least(sync_failures + 1, ${ESPERAS.length})` })
    .where("owner_id", "=", titular)
    .where("id", "=", id)
    .returning("sync_failures")
    .executeTakeFirst();
  if (!linha) return;
  // A carga pela metade pode ser a causa: a próxima tentativa começa limpa.
  await esquecerCarga(contexto, id);
  const espera = ESPERAS[Number(linha.sync_failures) - 1] ?? 360;
  await planejarEventos(fontes, contexto, id, em(agora, espera * MINUTO_MS));
}

/** Reconectar recomeça só os calendários daquela conta, sem a espera da falha anterior. */
export async function recomecarEventos(fontes: FontesDoModulo, contexto: Contexto, conexao: Id) {
  const { banco, titular } = contexto;
  const escolhidos = await banco
    .selectFrom("google_calendars")
    .select(["id", "visible"])
    .where("owner_id", "=", titular)
    .where("connection_id", "=", conexao)
    .execute();
  for (const escolhido of escolhidos) {
    const id = escolhido.id as Id;
    if (!(await manterEventos(fontes, contexto, id, escolhido.visible))) continue;
    await cancelarEventos(contexto, id);
    await esquecerCarga(contexto, id);
    await banco
      .updateTable("google_calendars")
      .set({ sync_failures: 0 })
      .where("owner_id", "=", titular)
      .where("id", "=", id)
      .execute();
    await planejarEventos(fontes, contexto, id);
  }
}

/**
 * Os calendários visíveis em atraso: o Google falhou, ou a fila está repetindo o pedido depois de
 * um erro. O atraso conta da última leitura completa; sem nenhuma, da escolha.
 */
export async function calendariosAtrasados({ banco, titular }: Contexto) {
  const repetindo = banco
    .selectFrom("jobs")
    .select("connection_id")
    .where("owner_id", "=", titular)
    .where("kind", "=", "conexoes")
    .where("entity_type", "=", SINCRONIZAR_EVENTOS)
    .where("status", "in", ["pending", "running"])
    .where("attempts", ">", 0)
    // Módulo desligado devolve o pedido e não é falha; erro vazio também fica de fora.
    .where("error_type", "!=", "Desligado");
  const linhas = await banco
    .selectFrom("google_calendars")
    .select(["id", "connection_id", "name", "synced_at", "changed_at"])
    .where("owner_id", "=", titular)
    .where("visible", "=", true)
    .where((e) => e.or([e("sync_failures", ">", 0), e("id", "in", repetindo)]))
    .orderBy("name")
    .orderBy("id")
    .execute();
  return linhas.map((linha) => ({
    id: linha.id as Id,
    conexao: linha.connection_id as Id,
    nome: linha.name as string | null,
    desde: ((linha.synced_at ?? linha.changed_at) as Date).toISOString(),
  }));
}

const ponto = z.object({
  dia: z.string().nullable(),
  instante: z.string().nullable(),
  fuso: z.string().nullable(),
});
const resposta = z.discriminatedUnion("situacao", [
  z.object({
    situacao: z.literal("lida"),
    eventos: z.array(
      z.object({
        id: z.string().min(1),
        cancelado: z.boolean(),
        versao: z.string().nullable().optional(),
        organiza: z.boolean().optional(),
        convidadosPodemMudar: z.boolean().optional(),
        titulo: z.string().nullable(),
        inicio: ponto.nullable(),
        fim: ponto.nullable(),
        serie: z.string().nullable(),
        inicioOriginal: ponto.nullable(),
        recorrencia: z.array(z.string()),
        icalUid: z.string().nullable(),
        participantes: z.array(
          z.object({
            nome: z.string().nullable(),
            endereco: z.string().nullable(),
            resposta: z.enum(["accepted", "tentative", "declined", "needsAction"]).nullable(),
          }),
        ),
        participantesIncompletos: z.boolean(),
        minhaResposta: z.enum(["accepted", "tentative", "declined", "needsAction"]).nullable(),
        local: z.string().nullable(),
        link: z.string().nullable().transform(linkSeguroDoGoogle),
      }),
    ),
    cursor: z.string().min(1).nullable(),
    proxima: z.string().min(1).nullable(),
    fusoCalendario: z.string().optional(),
  }),
  z.object({ situacao: z.literal("cursor_vencido") }),
  z.object({ situacao: z.literal("credencial_rejeitada") }),
]);
type Resposta = z.infer<typeof resposta> | null;
export type EventosPreparados = {
  tipo: typeof SINCRONIZAR_EVENTOS;
  conexao: Id;
  geracao: number;
  cursorAnterior: string | null;
  carga: {
    generation: string;
    page_token: string;
    base_cursor: string | null;
    full_reload: boolean;
    since_at: Date;
    connection_generation: number;
    seen_tokens: string[];
  } | null;
  desde: string;
  resposta: Resposta;
};

export async function prepararEventos(
  fontes: FontesDoModulo,
  id: Id,
  ler: Ler,
): Promise<EventosPreparados | null> {
  const alvo = await ler(async (contexto) => {
    const calendario = await contexto.banco
      .selectFrom("google_calendars")
      .select(["connection_id", "external_id", "sync_cursor", "visible"])
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .executeTakeFirst();
    if (!calendario || !(await manterEventos(fontes, contexto, id, calendario.visible)))
      return null;
    const conexao = calendario.connection_id as Id;
    const geracao = await geracaoDoConteudo(contexto, {
      conexao,
      permissao: CONSULTAR_EVENTOS,
    });
    if (geracao === null) return null;
    const credencial = await lerCredencial(fontes.segredos, contexto, conexao);
    if (!credencial) return null;
    const carga = await sql<
      EventosPreparados["carga"]
    >`SELECT generation, page_token, base_cursor, full_reload, since_at, connection_generation, seen_tokens FROM google_event_loads WHERE owner_id = ${contexto.titular}::uuid AND calendar_id = ${id}::uuid`.execute(
      contexto.banco,
    );
    return {
      carga: carga.rows[0] ?? null,
      conexao,
      geracao,
      externo: calendario.external_id as string,
      cursor: calendario.sync_cursor as string | null,
      acesso: credencial.acesso,
      desde: inicioDaJanela(contexto.agora),
    };
  });
  if (!alvo) return null;
  const provedor = fontes.provedores.get(GOOGLE);
  if (!provedor?.listarEventos) return null;
  const listar = provedor.listarEventos;
  const resultado = await chamar(
    provedor,
    "listar_eventos",
    fontes,
    async (sinal) => {
      try {
        const carga =
          alvo.carga?.connection_generation === alvo.geracao &&
          alvo.carga.base_cursor === alvo.cursor
            ? alvo.carga
            : null;
        const rodada = await listar(
          alvo.acesso,
          alvo.externo,
          carga?.full_reload ? null : alvo.cursor,
          carga ? carga.since_at.toISOString() : alvo.desde,
          carga?.page_token || null,
          sinal,
        );
        if (
          rodada.situacao === "lida" &&
          rodada.proxima &&
          (rodada.proxima === carga?.page_token || carga?.seen_tokens.includes(rodada.proxima))
        )
          throw new Error();
        return rodada;
      } catch (erro) {
        if (erro instanceof CredencialRejeitadaPeloGoogle)
          return { situacao: "credencial_rejeitada" };
        throw erro;
      }
    },
    resposta,
  );
  return {
    tipo: SINCRONIZAR_EVENTOS,
    conexao: alvo.conexao,
    geracao: alvo.geracao,
    cursorAnterior: alvo.cursor,
    carga: alvo.carga,
    desde: alvo.desde,
    resposta: resultado,
  };
}

class FusoNaoReconhecido extends Error {}

function valoresDoEvento(evento: EventoDoGoogle, fusoCalendario?: string) {
  const conferir = (p: EventoDoGoogle["inicio"]) => {
    if (!p) return { dia: null, instante: null, fuso: null };
    let zona = null;
    if (p.fuso) {
      try {
        zona = fuso(p.fuso);
      } catch {
        try {
          if (!fusoCalendario) throw new FusoNaoReconhecido();
          zona = fuso(fusoCalendario);
        } catch {
          throw new FusoNaoReconhecido();
        }
      }
    }
    let momento = null;
    if (p.instante) {
      if (/(?:Z|[+-]\d{2}:\d{2})$/.test(p.instante)) momento = instante(p.instante);
      else if (zona) momento = instanteDaParede(p.instante, zona);
      if (!momento) throw new Error("Instante do evento inválido.");
    }
    return {
      dia: p.dia ? diaCivil(p.dia) : null,
      instante: momento,
      fuso: zona,
    };
  };
  const inicio = conferir(evento.inicio);
  const fim = conferir(evento.fim);
  const original = evento.inicioOriginal ? conferir(evento.inicioOriginal) : null;
  return {
    title: evento.titulo,
    source_etag: evento.versao ?? null,
    organizer_self: evento.organiza === true,
    guests_can_modify: evento.convidadosPodemMudar === true,
    ical_uid: evento.icalUid,
    attendees: evento.participantes.map(({ nome, endereco, resposta }) => ({
      name: nome,
      email: endereco,
      response: resposta,
    })),
    attendees_incomplete: evento.participantesIncompletos,
    self_response: evento.minhaResposta,
    location: evento.local,
    meeting_url: evento.link,
    cancelled: evento.cancelado,
    start_day: inicio.dia,
    start_at: inicio.instante,
    start_zone: inicio.fuso,
    end_day: fim.dia,
    end_at: fim.instante,
    end_zone: fim.fuso,
    series_id: evento.serie,
    original_start: original
      ? JSON.stringify({
          date: original.dia,
          date_time: original.instante,
          time_zone: original.fuso,
        })
      : null,
    recurrence: [...evento.recorrencia],
    next_retention_check: null,
  };
}

export async function gravarEventos(
  fontes: FontesDoModulo,
  contexto: Contexto,
  id: Id,
  preparada: EventosPreparados,
) {
  const { banco, titular, agora } = contexto;
  await travarDiario(contexto);
  const conexao = await lerConexao(contexto, preparada.conexao, "escrita");
  if (!conexao || !aceitaResultado(conexao, preparada.geracao)) return;
  if (
    (await geracaoDoConteudo(contexto, {
      conexao: preparada.conexao,
      permissao: CONSULTAR_EVENTOS,
    })) !== preparada.geracao
  )
    return;
  const calendario = await banco
    .selectFrom("google_calendars")
    .select(["visible", "sync_cursor", "sync_failures"])
    .where("owner_id", "=", titular)
    .where("id", "=", id)
    .forUpdate()
    .executeTakeFirst();
  if (!calendario || !(await manterEventos(fontes, contexto, id, calendario.visible))) return;
  const retomar = () =>
    agendar(contexto, {
      id: fontes.ids.novo(),
      modulo: "conexoes",
      tipo: SINCRONIZAR_EVENTOS,
      entidade: id,
      conta: id,
      para: agora,
    });
  // A migração pode reiniciar o cursor enquanto o pedido anterior está no Google.
  if (calendario.sync_cursor !== preparada.cursorAnterior) {
    await retomar();
    return;
  }
  const resultado = preparada.resposta;
  if (!resultado || resultado.situacao === "credencial_rejeitada") {
    const tentativas = Math.min(Number(calendario.sync_failures) + 1, ESPERAS.length);
    await banco
      .updateTable("google_calendars")
      .set({ sync_failures: tentativas })
      .where("owner_id", "=", titular)
      .where("id", "=", id)
      .execute();
    await agendar(contexto, {
      id: fontes.ids.novo(),
      modulo: "conexoes",
      tipo: SINCRONIZAR_EVENTOS,
      entidade: id,
      conta: id,
      para: em(agora, (ESPERAS[tentativas - 1] ?? 360) * MINUTO_MS),
    });
    if (resultado?.situacao === "credencial_rejeitada") return "renovar" as const;
    return;
  }
  const cargaAtual = await sql<
    NonNullable<EventosPreparados["carga"]>
  >`SELECT generation, page_token, base_cursor, full_reload, since_at, connection_generation, seen_tokens FROM google_event_loads WHERE owner_id=${titular}::uuid AND calendar_id=${id}::uuid FOR UPDATE`.execute(
    banco,
  );
  const existente = cargaAtual.rows[0] ?? null;
  if (
    (existente?.generation ?? null) !== (preparada.carga?.generation ?? null) ||
    (existente?.page_token ?? null) !== (preparada.carga?.page_token ?? null)
  ) {
    await retomar();
    return;
  }
  const valida =
    existente &&
    existente.connection_generation === preparada.geracao &&
    existente.base_cursor === preparada.cursorAnterior
      ? existente
      : null;
  if (existente && !valida)
    await sql`DELETE FROM google_event_loads WHERE owner_id=${titular}::uuid AND calendar_id=${id}::uuid`.execute(
      banco,
    );
  if (resultado.situacao === "cursor_vencido") {
    await sql`DELETE FROM google_event_loads WHERE owner_id=${titular}::uuid AND calendar_id=${id}::uuid`.execute(
      banco,
    );
    await sql`INSERT INTO google_event_loads (owner_id, calendar_id, generation, connection_generation, base_cursor, full_reload, since_at, page_token, started_at)
      VALUES (${titular}::uuid, ${id}::uuid, ${fontes.ids.novo()}::uuid, ${preparada.geracao}, ${preparada.cursorAnterior}, true, ${preparada.desde}::timestamptz, '', ${agora}::timestamptz)`.execute(
      banco,
    );
    await agendar(contexto, {
      id: fontes.ids.novo(),
      modulo: "conexoes",
      tipo: SINCRONIZAR_EVENTOS,
      entidade: id,
      conta: id,
      para: agora,
    });
    return;
  }
  const geracao = valida?.generation ?? fontes.ids.novo();
  const completa = valida?.full_reload ?? !preparada.cursorAnterior;
  const registros: object[] = [];
  let fusosIgnorados = 0;
  for (const evento of resultado.eventos) {
    if (evento.cancelado && (!evento.serie || !evento.inicioOriginal)) {
      registros.push({ external_id: evento.id, remover: true });
      continue;
    }
    let valores: ReturnType<typeof valoresDoEvento>;
    try {
      valores = valoresDoEvento(evento, resultado.fusoCalendario);
    } catch (erro) {
      if (!(erro instanceof FusoNaoReconhecido)) throw erro;
      fusosIgnorados += 1;
      continue;
    }
    const corte = inicioDaJanela(agora);
    const limite =
      valores.end_day ??
      valores.end_at ??
      valores.start_day ??
      valores.start_at ??
      evento.inicioOriginal?.dia ??
      evento.inicioOriginal?.instante ??
      null;
    const remover =
      evento.recorrencia.length === 0 &&
      limite !== null &&
      (limite.length === 10 ? limite < corte.slice(0, 10) : Date.parse(limite) < Date.parse(corte));
    registros.push({ external_id: evento.id, id: fontes.ids.novo(), remover, ...valores });
  }
  if (fusosIgnorados)
    fontes.registrar({
      evento: "conexao",
      nome: GOOGLE,
      codigo: "evento_fuso_nao_reconhecido",
      duracao_ms: 0,
      contagem: fusosIgnorados,
    });
  const pagina = JSON.stringify(registros);
  if (!valida) {
    await sql`INSERT INTO google_event_loads (owner_id, calendar_id, generation, connection_generation, base_cursor, full_reload, since_at, page_token, payload, started_at)
      VALUES (${titular}::uuid, ${id}::uuid, ${geracao}::uuid, ${preparada.geracao}, ${preparada.cursorAnterior}, ${completa}, ${preparada.desde}::timestamptz, ${resultado.proxima ?? ""}, ${pagina}::jsonb, ${agora}::timestamptz)`.execute(
      banco,
    );
  } else {
    await sql`UPDATE google_event_loads SET version = version + 1, payload = payload || ${pagina}::jsonb, seen_tokens = array_append(seen_tokens, page_token), page_token = ${resultado.proxima ?? ""}
      WHERE owner_id=${titular}::uuid AND calendar_id=${id}::uuid AND generation=${geracao}::uuid`.execute(
      banco,
    );
  }
  if (resultado.proxima) {
    await banco
      .updateTable("google_calendars")
      .set({ sync_failures: 0 })
      .where("owner_id", "=", titular)
      .where("id", "=", id)
      .execute();
    await agendar(contexto, {
      id: fontes.ids.novo(),
      modulo: "conexoes",
      tipo: SINCRONIZAR_EVENTOS,
      entidade: id,
      conta: id,
      para: agora,
    });
    return;
  }
  if (!resultado.cursor) throw new Error("Cursor ausente.");
  // Uma única operação por lote preserva os IDs já publicados e troca a geração na transação.
  const linhasDaCarga = sql`SELECT DISTINCT ON (v->>'external_id') v
    FROM google_event_loads, jsonb_array_elements(payload) WITH ORDINALITY AS p(v, ordem)
    WHERE owner_id=${titular}::uuid AND calendar_id=${id}::uuid AND generation=${geracao}::uuid
    ORDER BY v->>'external_id', ordem DESC`;
  const apagados = await apagarEventos(
    contexto,
    sql`e.calendar_id=${id}::uuid AND (
    EXISTS (SELECT 1 FROM (${linhasDaCarga}) AS linhas
      WHERE v->>'external_id'=e.external_id AND (v->>'remover')::boolean)
    OR (${completa} AND NOT EXISTS (SELECT 1 FROM (${linhasDaCarga}) AS linhas
      WHERE v->>'external_id'=e.external_id))
  )`,
  );
  const gravados = await sql<{ id: string; version: number }>`WITH linhas AS (
      SELECT DISTINCT ON (v->>'external_id') v FROM google_event_loads, jsonb_array_elements(payload) WITH ORDINALITY AS p(v, ordem)
      WHERE owner_id=${titular}::uuid AND calendar_id=${id}::uuid AND generation=${geracao}::uuid
      ORDER BY v->>'external_id', ordem DESC
    )
    INSERT INTO google_events (owner_id,id,calendar_id,external_id,title,cancelled,start_day,start_at,start_zone,end_day,end_at,end_zone,series_id,original_start,recurrence,changed_at,ical_uid,attendees,attendees_incomplete,self_response,location,meeting_url,source_etag,organizer_self,guests_can_modify,attendees_verified)
    SELECT ${titular}::uuid, (v->>'id')::uuid, ${id}::uuid, v->>'external_id', v->>'title', (v->>'cancelled')::boolean,
      (v->>'start_day')::date, (v->>'start_at')::timestamptz, v->>'start_zone', (v->>'end_day')::date, (v->>'end_at')::timestamptz, v->>'end_zone', v->>'series_id',
      (v->>'original_start')::jsonb, ARRAY(SELECT jsonb_array_elements_text(v->'recurrence')), ${agora}::timestamptz,
      v->>'ical_uid', coalesce(v->'attendees', '[]'::jsonb), coalesce((v->>'attendees_incomplete')::boolean, false), v->>'self_response', v->>'location', v->>'meeting_url', v->>'source_etag', coalesce((v->>'organizer_self')::boolean, false), coalesce((v->>'guests_can_modify')::boolean, false), true
    FROM linhas WHERE NOT (v->>'remover')::boolean
    ON CONFLICT (owner_id,calendar_id,external_id) DO UPDATE SET title=excluded.title, cancelled=excluded.cancelled,
      start_day=excluded.start_day, start_at=excluded.start_at, start_zone=excluded.start_zone,
      end_day=excluded.end_day, end_at=excluded.end_at, end_zone=excluded.end_zone, series_id=excluded.series_id,
      original_start=excluded.original_start, recurrence=excluded.recurrence, next_retention_check=NULL,
      ical_uid=excluded.ical_uid, attendees=excluded.attendees, attendees_incomplete=excluded.attendees_incomplete,
      self_response=excluded.self_response, location=excluded.location, meeting_url=excluded.meeting_url, attendees_verified=true,
      source_etag=excluded.source_etag, organizer_self=excluded.organizer_self, guests_can_modify=excluded.guests_can_modify,
      changed_at=excluded.changed_at, version=google_events.version+1
    RETURNING id, version`.execute(banco);
  await anotarEventos(contexto, gravados.rows);
  if (apagados || gravados.rows.length) {
    await fontes.aoMudarEventos?.(contexto);
  }
  await sql`DELETE FROM google_event_loads WHERE owner_id=${titular}::uuid AND calendar_id=${id}::uuid AND generation=${geracao}::uuid`.execute(
    banco,
  );
  await banco
    .updateTable("google_calendars")
    .set({ sync_cursor: resultado.cursor, synced_at: agora, sync_failures: 0 })
    .where("owner_id", "=", titular)
    .where("id", "=", id)
    .execute();
  const leitura = await banco
    .selectFrom("connections")
    .select("events_read_at")
    .where("owner_id", "=", titular)
    .where("id", "=", preparada.conexao)
    .executeTakeFirst();
  await agendar(contexto, {
    id: fontes.ids.novo(),
    modulo: "conexoes",
    tipo: SINCRONIZAR_EVENTOS,
    entidade: id,
    conta: id,
    para: em(
      agora,
      intervaloDeConferencia(agora, (leitura?.events_read_at as Date | null) ?? null),
    ),
  });
}

export async function limparEventosVencidos(contexto: Contexto) {
  const corte = inicioDaJanela(contexto.agora);
  await apagarEventos(
    contexto,
    sql`cardinality(recurrence) = 0 AND CASE
      WHEN end_day IS NOT NULL THEN end_day < ${corte.slice(0, 10)}::date
      WHEN end_at IS NOT NULL THEN end_at < ${corte}::timestamptz
      WHEN start_day IS NOT NULL THEN start_day < ${corte.slice(0, 10)}::date
      WHEN start_at IS NOT NULL THEN start_at < ${corte}::timestamptz
      WHEN original_start->>'date' IS NOT NULL THEN (original_start->>'date')::date < ${corte.slice(0, 10)}::date
      WHEN original_start->>'date_time' IS NOT NULL THEN (original_start->>'date_time')::timestamptz < ${corte}::timestamptz
      ELSE false
    END`,
  );
}
