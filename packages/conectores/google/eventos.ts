import { CredencialRejeitadaPeloGoogle } from "./calendarios.ts";

/** Leitura completa de uma rodada de eventos. O cursor só sai junto com todas as páginas. */
export const ESCOPO_DE_EVENTOS_GOOGLE = "https://www.googleapis.com/auth/calendar.events.readonly";
/** Escrita limitada às agendas da própria pessoa, pedida somente ao editar. */
export const ESCOPO_DE_ESCRITA_PROPRIA_GOOGLE =
  "https://www.googleapis.com/auth/calendar.events.owned";

export interface PontoDoEvento {
  dia: string | null;
  instante: string | null;
  fuso: string | null;
}
export interface EventoDoGoogle {
  id: string;
  cancelado: boolean;
  versao?: string | null | undefined;
  organiza?: boolean | undefined;
  convidadosPodemMudar?: boolean | undefined;
  titulo: string | null;
  inicio: PontoDoEvento | null;
  fim: PontoDoEvento | null;
  serie: string | null;
  inicioOriginal: PontoDoEvento | null;
  recorrencia: readonly string[];
  icalUid: string | null;
  participantes: {
    nome: string | null;
    endereco: string | null;
    resposta: RespostaDoParticipante | null;
  }[];
  participantesIncompletos: boolean;
  minhaResposta: RespostaDoParticipante | null;
  local: string | null;
  link: string | null;
}
export type RespostaDoParticipante = "accepted" | "tentative" | "declined" | "needsAction";

function respostaDoParticipante(valor: unknown): RespostaDoParticipante | null {
  return valor === "accepted" ||
    valor === "tentative" ||
    valor === "declined" ||
    valor === "needsAction"
    ? valor
    : null;
}

function linkSeguro(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  try {
    const url = new URL(valor);
    return url.protocol === "https:" && url.hostname && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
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
  const convidados = Array.isArray(dado.attendees) ? dado.attendees : [];
  const participantes: EventoDoGoogle["participantes"] = [];
  const recursos: string[] = [];
  let minhaResposta: RespostaDoParticipante | null = null;
  for (const valor of convidados) {
    if (!valor || typeof valor !== "object" || Array.isArray(valor)) continue;
    const convidado = valor as Record<string, unknown>;
    const resposta = respostaDoParticipante(convidado.responseStatus);
    if (convidado.resource === true) {
      if (typeof convidado.displayName === "string" && convidado.displayName.trim())
        recursos.push(convidado.displayName.trim());
      continue;
    }
    if (convidado.self === true) {
      minhaResposta = resposta;
      continue;
    }
    const nome = typeof convidado.displayName === "string" ? convidado.displayName : null;
    const endereco = typeof convidado.email === "string" ? convidado.email : null;
    if (nome || endereco) participantes.push({ nome, endereco, resposta });
  }
  const conferencia =
    dado.conferenceData &&
    typeof dado.conferenceData === "object" &&
    !Array.isArray(dado.conferenceData)
      ? (dado.conferenceData as Record<string, unknown>).entryPoints
      : null;
  const entradaVideo = Array.isArray(conferencia)
    ? conferencia.find(
        (entrada) =>
          entrada &&
          typeof entrada === "object" &&
          entrada.entryPointType === "video" &&
          linkSeguro(entrada.uri),
      )
    : null;
  const local = typeof dado.location === "string" ? dado.location.trim() : "";
  const locais = [...new Set([local, ...recursos].filter(Boolean))];
  return {
    id: dado.id,
    cancelado,
    versao: typeof dado.etag === "string" && dado.etag ? dado.etag : null,
    organiza:
      !!dado.organizer &&
      typeof dado.organizer === "object" &&
      !Array.isArray(dado.organizer) &&
      (dado.organizer as Record<string, unknown>).self === true,
    convidadosPodemMudar: dado.guestsCanModify === true,
    icalUid: typeof dado.iCalUID === "string" && dado.iCalUID.trim() ? dado.iCalUID : null,
    participantes,
    participantesIncompletos: dado.attendeesOmitted === true,
    minhaResposta,
    local: locais.length ? locais.join(" · ") : null,
    link: linkSeguro(dado.hangoutLink) ?? linkSeguro(entradaVideo?.uri),
    titulo: typeof dado.summary === "string" ? dado.summary : null,
    inicio,
    fim,
    serie: typeof dado.recurringEventId === "string" ? dado.recurringEventId : null,
    inicioOriginal: ponto(dado.originalStartTime),
    recorrencia: (dado.recurrence as string[] | undefined) ?? [],
  };
}

export type PaginaDeEventos =
  | { situacao: "cursor_vencido" }
  | {
      situacao: "lida";
      eventos: EventoDoGoogle[];
      proxima: string | null;
      cursor: string | null;
      fusoCalendario?: string;
    };

/** Uma página por chamada permite retomar uma carga sem recomeçar as anteriores. */
export async function listarPaginaDeEventosDoGoogle({
  acesso,
  calendario,
  cursor,
  desde,
  pagina,
  sinal,
  transportar,
}: {
  acesso: string;
  calendario: string;
  cursor: string | null;
  desde: string;
  pagina: string | null;
  sinal: AbortSignal;
  transportar: (pedido: Request) => Promise<Response>;
}): Promise<PaginaDeEventos> {
  try {
    sinal.throwIfAborted();
    const url = new URL(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendario)}/events`,
    );
    url.searchParams.set("singleEvents", "false");
    url.searchParams.set("showDeleted", "true");
    if (cursor) url.searchParams.set("syncToken", cursor);
    else url.searchParams.set("timeMin", desde);
    if (pagina) url.searchParams.set("pageToken", pagina);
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
    if (
      dados.nextPageToken !== undefined &&
      (typeof dados.nextPageToken !== "string" || !dados.nextPageToken)
    )
      throw new Error();
    const proxima = typeof dados.nextPageToken === "string" ? dados.nextPageToken : null;
    const seguinte =
      typeof dados.nextSyncToken === "string" && dados.nextSyncToken ? dados.nextSyncToken : null;
    if (!proxima && !seguinte) throw new Error();
    return {
      situacao: "lida",
      eventos: dados.items.map(evento),
      proxima,
      cursor: seguinte,
      ...(typeof dados.timeZone === "string" && dados.timeZone
        ? { fusoCalendario: dados.timeZone }
        : {}),
    };
  } catch (erro) {
    if (erro instanceof CredencialRejeitadaPeloGoogle) throw erro;
    throw new Error("Não foi possível consultar os eventos do Google.");
  }
}

/** Compatibilidade para consumidores que precisam de uma rodada completa. */
export async function listarEventosDoGoogle(opcoes: {
  acesso: string;
  calendario: string;
  cursor: string | null;
  desde: string;
  sinal: AbortSignal;
  transportar: (pedido: Request) => Promise<Response>;
}): Promise<
  | { situacao: "cursor_vencido" }
  | { situacao: "lida"; eventos: EventoDoGoogle[]; cursor: string; fusoCalendario?: string }
> {
  const eventos: EventoDoGoogle[] = [];
  const visitadas = new Set<string>();
  let pagina: string | null = null;
  let zona: string | undefined;
  do {
    if (pagina) {
      if (visitadas.has(pagina))
        throw new Error("Não foi possível consultar os eventos do Google.");
      visitadas.add(pagina);
    }
    const lida = await listarPaginaDeEventosDoGoogle({ ...opcoes, pagina });
    if (lida.situacao === "cursor_vencido") return lida;
    eventos.push(...lida.eventos);
    zona = lida.fusoCalendario ?? zona;
    pagina = lida.proxima;
    if (!pagina && lida.cursor)
      return {
        situacao: "lida",
        eventos,
        cursor: lida.cursor,
        ...(zona && { fusoCalendario: zona }),
      };
  } while (pagina);
  throw new Error("Não foi possível consultar os eventos do Google.");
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
