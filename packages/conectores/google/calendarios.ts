export const ESCOPO_DE_CALENDARIOS_GOOGLE =
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly";

export class CredencialRejeitadaPeloGoogle extends Error {
  constructor() {
    super("Não foi possível consultar os calendários do Google.");
  }
}

export interface CalendarioDoGoogle {
  id: string;
  nome: string;
  /** Ausente quando a origem não informou; não autoriza escrita. */
  propria?: boolean | undefined;
}

interface PedidoDeCalendarios {
  acesso: string;
  sinal: AbortSignal;
  transportar: (pedido: Request) => Promise<Response>;
}

const LISTA = "https://www.googleapis.com/calendar/v3/users/me/calendarList";

function objeto(valor: unknown): Record<string, unknown> {
  if (typeof valor !== "object" || !valor || Array.isArray(valor)) throw new Error();
  return valor as Record<string, unknown>;
}

function lerPagina(valor: unknown) {
  const { items = [], nextPageToken } = objeto(valor);
  if (!Array.isArray(items)) throw new Error();
  if (nextPageToken !== undefined && typeof nextPageToken !== "string") throw new Error();

  const calendarios: CalendarioDoGoogle[] = [];
  for (const item of items) {
    const { id, summary, summaryOverride, deleted, accessRole } = objeto(item);
    if (deleted === true) continue;
    const nome =
      typeof summaryOverride === "string" && summaryOverride.trim() ? summaryOverride : summary;
    if (typeof id !== "string" || !id) throw new Error();
    calendarios.push({
      id,
      nome: typeof nome === "string" && nome.trim() ? nome : "Calendário sem nome",
      ...(typeof accessRole === "string" ? { propria: accessRole === "owner" } : {}),
    });
  }
  return { calendarios, proxima: nextPageToken };
}

/** A lista só é publicada depois de obter todas as páginas. */
export async function listarCalendariosDoGoogle({
  acesso,
  sinal,
  transportar,
}: PedidoDeCalendarios): Promise<CalendarioDoGoogle[]> {
  try {
    const calendarios: CalendarioDoGoogle[] = [];
    const visitadas = new Set<string>();
    let pagina: string | undefined;

    do {
      sinal.throwIfAborted();
      const url = new URL(LISTA);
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
      const lida = lerPagina(await resposta.json());
      sinal.throwIfAborted();
      calendarios.push(...lida.calendarios);
      pagina = lida.proxima;
    } while (pagina);

    return calendarios;
  } catch (erro) {
    if (erro instanceof CredencialRejeitadaPeloGoogle) throw erro;
    // O provedor e o transporte podem repetir os dados recebidos na mensagem de erro.
    throw new Error("Não foi possível consultar os calendários do Google.");
  }
}
