import { CredencialRejeitadaPeloGoogle } from "./calendarios.ts";

/** Leitura completa de uma rodada de eventos. O cursor só sai junto com todas as páginas. */
export const ESCOPO_DE_EVENTOS_GOOGLE = "https://www.googleapis.com/auth/calendar.events.readonly";

export interface PontoDoEvento {
  dia: string | null;
  instante: string | null;
  fuso: string | null;
}
export interface EventoDoGoogle {
  id: string;
  cancelado: boolean;
  titulo: string | null;
  inicio: PontoDoEvento | null;
  fim: PontoDoEvento | null;
  serie: string | null;
  inicioOriginal: PontoDoEvento | null;
  recorrencia: readonly string[];
}

function objeto(valor: unknown): Record<string, unknown> {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) throw new Error();
  return valor as Record<string, unknown>;
}

function ponto(valor: unknown): PontoDoEvento | null {
  if (valor === undefined) return null;
  const dado = objeto(valor);
  const dia =
    typeof dado.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dado.date) ? dado.date : null;
  const instante =
    typeof dado.dateTime === "string" && Number.isFinite(Date.parse(dado.dateTime))
      ? dado.dateTime
      : null;
  if ((dia === null) === (instante === null)) throw new Error();
  return { dia, instante, fuso: typeof dado.timeZone === "string" ? dado.timeZone : null };
}

function evento(valor: unknown): EventoDoGoogle {
  const dado = objeto(valor);
  if (typeof dado.id !== "string" || !dado.id) throw new Error();
  const cancelado = dado.status === "cancelled";
  const inicio = ponto(dado.start);
  const fim = ponto(dado.end);
  if (!cancelado && (!inicio || !fim)) throw new Error();
  if (
    dado.recurrence !== undefined &&
    (!Array.isArray(dado.recurrence) || dado.recurrence.some((v) => typeof v !== "string"))
  )
    throw new Error();
  return {
    id: dado.id,
    cancelado,
    titulo: typeof dado.summary === "string" ? dado.summary : null,
    inicio,
    fim,
    serie: typeof dado.recurringEventId === "string" ? dado.recurringEventId : null,
    inicioOriginal: ponto(dado.originalStartTime),
    recorrencia: (dado.recurrence as string[] | undefined) ?? [],
  };
}

export async function listarEventosDoGoogle({
  acesso,
  calendario,
  cursor,
  desde,
  sinal,
  transportar,
}: {
  acesso: string;
  calendario: string;
  cursor: string | null;
  desde: string;
  sinal: AbortSignal;
  transportar: (pedido: Request) => Promise<Response>;
}): Promise<
  { situacao: "cursor_vencido" } | { situacao: "lida"; eventos: EventoDoGoogle[]; cursor: string }
> {
  try {
    const eventos: EventoDoGoogle[] = [];
    const visitadas = new Set<string>();
    let pagina: string | null = null;
    do {
      sinal.throwIfAborted();
      const url = new URL(
        `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendario)}/events`,
      );
      url.searchParams.set("singleEvents", "false");
      url.searchParams.set("showDeleted", "true");
      if (cursor) url.searchParams.set("syncToken", cursor);
      else url.searchParams.set("timeMin", desde);
      if (pagina) {
        if (visitadas.has(pagina)) throw new Error();
        visitadas.add(pagina);
        url.searchParams.set("pageToken", pagina);
      }
      const resposta = await transportar(
        new Request(url, {
          headers: { authorization: `Bearer ${acesso}` },
          redirect: "error",
          signal: sinal,
        }),
      );
      if (resposta.status === 401) throw new CredencialRejeitadaPeloGoogle();
      if (resposta.status === 410 && cursor) return { situacao: "cursor_vencido" };
      if (!resposta.ok) throw new Error();
      const dados = objeto(await resposta.json());
      if (!Array.isArray(dados.items)) throw new Error();
      eventos.push(...dados.items.map(evento));
      if (
        dados.nextPageToken !== undefined &&
        (typeof dados.nextPageToken !== "string" || !dados.nextPageToken)
      )
        throw new Error();
      pagina = typeof dados.nextPageToken === "string" ? dados.nextPageToken : null;
      if (!pagina) {
        if (typeof dados.nextSyncToken !== "string" || !dados.nextSyncToken) throw new Error();
        return { situacao: "lida", eventos, cursor: dados.nextSyncToken };
      }
    } while (pagina);
    throw new Error();
  } catch (erro) {
    if (erro instanceof CredencialRejeitadaPeloGoogle) throw erro;
    throw new Error("Não foi possível consultar os eventos do Google.");
  }
}

/** Só a primeira ocorrência cujo fim está depois do limite; falha nunca significa ausência. */
export async function proximaOcorrenciaDoGoogle({
  acesso,
  calendario,
  serie,
  desde,
  sinal,
  transportar,
}: {
  acesso: string;
  calendario: string;
  serie: string;
  desde: string;
  sinal: AbortSignal;
  transportar: (pedido: Request) => Promise<Response>;
}): Promise<PontoDoEvento | null> {
  try {
    const visitadas = new Set<string>();
    let pagina: string | null = null;
    do {
      sinal.throwIfAborted();
      const url = new URL(
        `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendario)}/events/${encodeURIComponent(serie)}/instances`,
      );
      url.searchParams.set("timeMin", desde);
      url.searchParams.set("maxResults", "1");
      if (pagina) {
        if (visitadas.has(pagina)) throw new Error();
        visitadas.add(pagina);
        url.searchParams.set("pageToken", pagina);
      }
      const resposta = await transportar(
        new Request(url, {
          headers: { authorization: `Bearer ${acesso}` },
          redirect: "error",
          signal: sinal,
        }),
      );
      if (resposta.status === 401) throw new CredencialRejeitadaPeloGoogle();
      if (!resposta.ok) throw new Error();
      const dados = objeto(await resposta.json());
      if (!Array.isArray(dados.items) || dados.items.length > 1) throw new Error();
      if (dados.items.length) {
        const ocorrencia = objeto(dados.items[0]);
        if (ocorrencia.status !== "cancelled") {
          const fim = ponto(ocorrencia.end);
          if (!fim) throw new Error();
          return fim;
        }
      }
      if (
        dados.nextPageToken !== undefined &&
        (typeof dados.nextPageToken !== "string" || !dados.nextPageToken)
      )
        throw new Error();
      pagina = typeof dados.nextPageToken === "string" ? dados.nextPageToken : null;
    } while (pagina);
    return null;
  } catch (erro) {
    if (erro instanceof CredencialRejeitadaPeloGoogle) throw erro;
    throw new Error("Não foi possível consultar as ocorrências do Google.");
  }
}
