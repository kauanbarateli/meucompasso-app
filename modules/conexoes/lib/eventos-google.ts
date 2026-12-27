import type { Id } from "@app/base/identificadores";
import { diaCivil, fuso, instante, instanteDaParede } from "@app/base/tempo";
import { CredencialRejeitadaPeloGoogle } from "@app/conectores/google/calendarios";
import type { EventoDoGoogle } from "@app/conectores/google/eventos";
import { agendar, type Contexto, type Ler } from "@app/servidor/modulo";
import { sql } from "kysely";
import { z } from "zod";
import { aceitaResultado } from "../dominio.ts";
import { geracaoDoConteudo } from "./conteudo.ts";
import { em } from "./fila.ts";
import type { FontesDoModulo } from "./fontes.ts";
import { CONSULTAR_EVENTOS, GOOGLE } from "./google-constantes.ts";
import { inicioDaJanela, intervaloDeConferencia } from "./janela-google.ts";
import { lerConexao } from "./linhas.ts";
import { chamar, lerCredencial } from "./provedor.ts";

export const SINCRONIZAR_EVENTOS = "sincronizarEventosDoGoogle";
const MINUTO_MS = 60_000;
const ESPERAS = [1, 5, 15, 30, 60, 180, 360] as const;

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
    .select("connection_id")
    .where("owner_id", "=", titular)
    .where("id", "=", calendario)
    .where("visible", "=", true)
    .executeTakeFirst();
  if (
    !linha ||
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
        titulo: z.string().nullable(),
        inicio: ponto.nullable(),
        fim: ponto.nullable(),
        serie: z.string().nullable(),
        inicioOriginal: ponto.nullable(),
        recorrencia: z.array(z.string()),
      }),
    ),
    cursor: z.string().min(1),
    completa: z.boolean(),
  }),
  z.object({ situacao: z.literal("credencial_rejeitada") }),
]);
type Resposta = z.infer<typeof resposta> | null;
export type EventosPreparados = {
  tipo: typeof SINCRONIZAR_EVENTOS;
  conexao: Id;
  geracao: number;
  cursorAnterior: string | null;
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
      .select(["connection_id", "external_id", "sync_cursor"])
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .where("visible", "=", true)
      .executeTakeFirst();
    if (!calendario) return null;
    const conexao = calendario.connection_id as Id;
    const geracao = await geracaoDoConteudo(contexto, {
      conexao,
      permissao: CONSULTAR_EVENTOS,
    });
    if (geracao === null) return null;
    const credencial = await lerCredencial(fontes.segredos, contexto, conexao);
    if (!credencial) return null;
    return {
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
        let rodada = await listar(alvo.acesso, alvo.externo, alvo.cursor, alvo.desde, sinal);
        const completa = !alvo.cursor || rodada.situacao === "cursor_vencido";
        if (rodada.situacao === "cursor_vencido")
          rodada = await listar(alvo.acesso, alvo.externo, null, alvo.desde, sinal);
        if (rodada.situacao !== "lida") throw new Error();
        return { ...rodada, completa };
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
    resposta: resultado,
  };
}

function valoresDoEvento(evento: EventoDoGoogle) {
  const conferir = (p: EventoDoGoogle["inicio"]) => {
    if (!p) return { dia: null, instante: null, fuso: null };
    const zona = p.fuso ? fuso(p.fuso) : null;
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
  if (!calendario?.visible || calendario.sync_cursor !== preparada.cursorAnterior) return;
  const resultado = preparada.resposta;
  if (resultado?.situacao !== "lida") {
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
  if (resultado.completa) {
    const presentes = resultado.eventos.map((evento) => evento.id);
    await banco
      .deleteFrom("google_events")
      .where("owner_id", "=", titular)
      .where("calendar_id", "=", id)
      .where(sql<boolean>`external_id <> ALL(${presentes}::text[])`)
      .execute();
  }
  for (const evento of resultado.eventos) {
    if (evento.cancelado && (!evento.serie || !evento.inicioOriginal)) {
      await banco
        .deleteFrom("google_events")
        .where("owner_id", "=", titular)
        .where("calendar_id", "=", id)
        .where("external_id", "=", evento.id)
        .execute();
      continue;
    }
    const valores = valoresDoEvento(evento);
    const corte = inicioDaJanela(agora);
    const final = evento.fim ?? evento.inicioOriginal ?? evento.inicio;
    const antesDoCorte = (ponto: EventoDoGoogle["inicio"]) => {
      if (!ponto) return false;
      if (ponto.dia) return ponto.dia < corte.slice(0, 10);
      if (ponto.instante) {
        const normalizado = /(?:Z|[+-]\d{2}:\d{2})$/.test(ponto.instante)
          ? instante(ponto.instante)
          : ponto.fuso
            ? instanteDaParede(ponto.instante, fuso(ponto.fuso))
            : null;
        if (!normalizado) return false;
        return Date.parse(normalizado) < Date.parse(corte);
      }
      return false;
    };
    // A exceção pode ter saído da janela mas ainda suprimir uma ocorrência original nela.
    const saiuDaJanela =
      evento.recorrencia.length === 0 &&
      antesDoCorte(final) &&
      (!evento.serie || !evento.inicioOriginal || antesDoCorte(evento.inicioOriginal));
    if (saiuDaJanela) {
      await banco
        .deleteFrom("google_events")
        .where("owner_id", "=", titular)
        .where("calendar_id", "=", id)
        .where("external_id", "=", evento.id)
        .execute();
      continue;
    }
    await banco
      .insertInto("google_events")
      .values({
        owner_id: titular,
        id: fontes.ids.novo(),
        calendar_id: id,
        external_id: evento.id,
        ...valores,
        changed_at: agora,
      })
      .onConflict((c) =>
        c
          .columns(["owner_id", "calendar_id", "external_id"])
          .doUpdateSet({ ...valores, changed_at: agora, version: sql`google_events.version + 1` }),
      )
      .execute();
  }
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
  await contexto.banco
    .deleteFrom("google_events")
    .where("owner_id", "=", contexto.titular)
    .where(sql<boolean>`cardinality(recurrence) = 0`)
    .where(sql<boolean>`(
      coalesce(end_at, start_at, (original_start->>'date_time')::timestamptz) < ${corte}::timestamptz
      OR coalesce(end_day, start_day, (original_start->>'date')::date) < ${corte.slice(0, 10)}::date
    )`)
    .where(sql<boolean>`(
      series_id IS NULL OR original_start IS NULL OR
      (original_start->>'date_time' IS NOT NULL AND (original_start->>'date_time')::timestamptz < ${corte}::timestamptz) OR
      (original_start->>'date' IS NOT NULL AND (original_start->>'date')::date < ${corte.slice(0, 10)}::date)
    )`)
    .execute();
}
