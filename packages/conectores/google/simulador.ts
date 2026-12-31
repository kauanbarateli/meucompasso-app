import { createHash } from "node:crypto";
import type { Concessao } from "../autorizacao.ts";
import { criarProvedorSimulado } from "../simulador-autorizacao.ts";
import { escoposDeAutorizacaoGoogle } from "./autorizacao.ts";
import { type CalendarioDoGoogle, ESCOPO_DE_CALENDARIOS_GOOGLE } from "./calendarios.ts";
import { ESCOPO_DE_ESCRITA_PROPRIA_GOOGLE, ESCOPO_DE_EVENTOS_GOOGLE } from "./eventos.ts";
import { type ContatoComFoto, ESCOPO_FOTOS_SIMULADO, selecionarFoto } from "./fotos.ts";

interface OpcoesDoGoogleSimulado {
  endereco: string;
  calendarios: (identidade: string) => readonly CalendarioDoGoogle[];
  eventos?: (identidade: string, calendario: string) => readonly Record<string, unknown>[];
  tamanhoPagina?: number;
  contatos?: (identidade: string) => readonly ContatoComFoto[];
  instancias?: (
    identidade: string,
    calendario: string,
    serie: string,
  ) => readonly Record<string, unknown>[] | null;
}

type ConcessaoSimulada = Pick<Concessao, "identidade" | "escopos">;

export function criarGoogleSimulado({
  endereco,
  calendarios,
  eventos = () => [],
  tamanhoPagina = 100,
  instancias,
  contatos = () => [],
}: OpcoesDoGoogleSimulado) {
  const autorizador = criarProvedorSimulado({ endereco });
  const nonces = new Map<string, string | null>();
  const cursores = new Map<
    string,
    { identidade: string; calendario: string; dados: Record<string, unknown>[] }
  >();
  const paginas = new Map<
    string,
    {
      identidade: string;
      calendario: string;
      dados: Record<string, unknown>[];
      cursor: string;
      restante: Record<string, unknown>[];
    }
  >();
  let sequencia = 0;
  const alteracoes = new Map<string, Map<string, Record<string, unknown> | null>>();
  const ocorrenciasLidas = new Map<string, Map<string, Record<string, unknown>>>();
  const escritas: { identidade: string; calendario: string; evento: string; metodo: string }[] = [];
  let perderResposta = false;
  const chaveDaAgenda = (identidade: string, calendario: string) =>
    JSON.stringify([identidade, calendario]);
  function eventosAtuais(identidade: string, calendario: string) {
    const porId = new Map(
      eventos(identidade, calendario).map((evento) => [String(evento.id), structuredClone(evento)]),
    );
    for (const [id, evento] of alteracoes.get(chaveDaAgenda(identidade, calendario)) ?? []) {
      if (evento === null) porId.delete(id);
      else porId.set(id, structuredClone(evento));
    }
    return [...porId.values()];
  }
  const porAcesso = new Map<string, ConcessaoSimulada>();
  const porRenovacao = new Map<string, ConcessaoSimulada>();

  return {
    ...autorizador,
    escritas,
    perderProximaResposta() {
      perderResposta = true;
    },
    eventosAtuais,
    enderecoDeAutorizacao(pedido: Parameters<typeof autorizador.enderecoDeAutorizacao>[0]) {
      const url = new URL(
        autorizador.enderecoDeAutorizacao({
          ...pedido,
          escopos: [
            ...escoposDeAutorizacaoGoogle(pedido.escopos),
            ...(pedido.escopos.includes(ESCOPO_FOTOS_SIMULADO) ? [ESCOPO_FOTOS_SIMULADO] : []),
          ],
        }),
      );
      url.searchParams.set("nonce", pedido.desafio);
      if (pedido.dicaDeConta) url.searchParams.set("login_hint", pedido.dicaDeConta);
      return url.toString();
    },
    decidir(endereco: string, decisao: Parameters<typeof autorizador.decidir>[1]) {
      const retorno = autorizador.decidir(endereco, decisao);
      const codigo = new URL(retorno).searchParams.get("code");
      if (codigo) nonces.set(codigo, new URL(endereco).searchParams.get("nonce"));
      return retorno;
    },
    async trocar(...args: Parameters<typeof autorizador.trocar>) {
      const esperado = createHash("sha256").update(args[0].verificador).digest("base64url");
      const nonce = nonces.get(args[0].codigo);
      nonces.delete(args[0].codigo);
      const concedida = await autorizador.trocar(...args);
      if (concedida.situacao === "concedido" && nonce !== esperado) {
        return {
          situacao: "identidade_indisponivel" as const,
          acesso: concedida.acesso,
          renovacao: concedida.renovacao,
          validadeSegundos: concedida.validadeSegundos,
        };
      }
      if (concedida.situacao === "concedido") {
        const dados = { identidade: concedida.identidade, escopos: concedida.escopos };
        porAcesso.set(concedida.acesso, dados);
        if (concedida.renovacao) porRenovacao.set(concedida.renovacao, dados);
      }
      return concedida;
    },
    async renovar(credencial: string, sinal: AbortSignal) {
      const renovada = await autorizador.renovar(credencial, sinal);
      const dados = porRenovacao.get(credencial);
      if (dados && renovada.situacao === "renovado") {
        porAcesso.set(renovada.acesso, dados);
        if (renovada.renovacao) porRenovacao.set(renovada.renovacao, dados);
      }
      return renovada;
    },
    async revogar(credencial: Parameters<typeof autorizador.revogar>[0], sinal: AbortSignal) {
      const dados = porAcesso.get(credencial.acesso);
      await autorizador.revogar(credencial, sinal);
      if (dados) autorizador.perder(dados.identidade.id, "revogada");
    },
    async buscarFoto(
      acesso: string,
      nome: string | null,
      endereco: string | null,
      sinal: AbortSignal,
    ) {
      sinal.throwIfAborted();
      const dados = porAcesso.get(acesso);
      if (!dados || !autorizador.aceita(acesso) || !dados.escopos.includes(ESCOPO_FOTOS_SIMULADO))
        return null;
      return selecionarFoto(endereco, nome, contatos(dados.identidade.id));
    },
    async transportar(pedido: Request) {
      pedido.signal.throwIfAborted();
      const url = new URL(pedido.url);
      const acesso = pedido.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
      const dados = acesso && porAcesso.get(acesso);
      if (!acesso || !dados || !autorizador.aceita(acesso))
        return new Response(null, { status: 401 });
      if (url.pathname === "/calendar/v3/users/me/calendarList") {
        if (!dados.escopos.includes(ESCOPO_DE_CALENDARIOS_GOOGLE))
          return new Response(null, { status: 403 });
        return Response.json({
          items: calendarios(dados.identidade.id).map(({ id, nome, propria }) => ({
            id,
            summary: nome,
            ...(propria === undefined ? {} : { accessRole: propria ? "owner" : "reader" }),
          })),
        });
      }
      const calendarioUnico = /^\/calendar\/v3\/users\/me\/calendarList\/([^/]+)$/.exec(
        url.pathname,
      );
      if (calendarioUnico?.[1] && pedido.method === "GET") {
        if (!dados.escopos.includes(ESCOPO_DE_CALENDARIOS_GOOGLE))
          return new Response(null, { status: 403 });
        const id = decodeURIComponent(calendarioUnico[1]);
        const calendario = calendarios(dados.identidade.id).find((item) => item.id === id);
        return calendario
          ? Response.json({
              id,
              summary: calendario.nome,
              accessRole: calendario.propria === true ? "owner" : "reader",
            })
          : new Response(null, { status: 404 });
      }
      const eventoUnico = /^\/calendar\/v3\/calendars\/([^/]+)\/events\/([^/]+)$/.exec(
        url.pathname,
      );
      const colecaoDeEventos = /^\/calendar\/v3\/calendars\/([^/]+)\/events$/.exec(url.pathname);
      if (eventoUnico || (colecaoDeEventos && pedido.method === "POST")) {
        const calendario = decodeURIComponent((eventoUnico ?? colecaoDeEventos)?.[1] ?? "");
        const conta = dados.identidade.id;
        const dono = calendarios(conta).find((item) => item.id === calendario);
        if (!dono) return new Response(null, { status: 404 });
        const mudando = pedido.method !== "GET";
        if (
          mudando &&
          (!dados.escopos.includes(ESCOPO_DE_ESCRITA_PROPRIA_GOOGLE) || dono.propria !== true)
        )
          return new Response(null, { status: 403 });
        if (
          !mudando &&
          !dados.escopos.includes(ESCOPO_DE_EVENTOS_GOOGLE) &&
          !dados.escopos.includes(ESCOPO_DE_ESCRITA_PROPRIA_GOOGLE)
        )
          return new Response(null, { status: 403 });
        const corpo =
          pedido.method === "PATCH" || pedido.method === "POST"
            ? ((await pedido.json()) as Record<string, unknown>)
            : {};
        const eventoId = eventoUnico?.[2]
          ? decodeURIComponent(eventoUnico[2])
          : typeof corpo.id === "string"
            ? corpo.id
            : "";
        const mudancas = alteracoes.get(chaveDaAgenda(conta, calendario));
        const anterior = mudancas?.has(eventoId)
          ? mudancas.get(eventoId)
          : (eventosAtuais(conta, calendario).find((item) => item.id === eventoId) ??
            ocorrenciasLidas.get(chaveDaAgenda(conta, calendario))?.get(eventoId));
        if (pedido.method === "GET")
          return anterior && anterior.status !== "cancelled"
            ? Response.json(anterior)
            : new Response(null, { status: 404 });
        if (pedido.method === "POST" && anterior) return new Response(null, { status: 409 });
        if (pedido.method !== "POST" && !anterior) return new Response(null, { status: 404 });
        if (anterior && pedido.headers.get("if-match") !== anterior.etag)
          return new Response(null, { status: 412 });
        const lista = alteracoes.get(chaveDaAgenda(conta, calendario)) ?? new Map();
        const gravado =
          pedido.method === "DELETE"
            ? anterior && typeof anterior.recurringEventId === "string"
              ? { ...anterior, status: "cancelled" }
              : null
            : {
                ...(pedido.method === "POST"
                  ? { organizer: { self: true }, status: "confirmed" }
                  : anterior),
                ...corpo,
                ...(pedido.method === "PATCH"
                  ? Object.fromEntries(
                      ["start", "end"].flatMap((campo) => {
                        const antigo = anterior?.[campo],
                          novo = corpo[campo];
                        return antigo &&
                          typeof antigo === "object" &&
                          !Array.isArray(antigo) &&
                          novo &&
                          typeof novo === "object" &&
                          !Array.isArray(novo)
                          ? [[campo, { ...antigo, ...novo }]]
                          : [];
                      }),
                    )
                  : {}),
                id: eventoId,
                etag: `"simulado-${++sequencia}"`,
              };
        lista.set(eventoId, gravado);
        alteracoes.set(chaveDaAgenda(conta, calendario), lista);
        escritas.push({ identidade: conta, calendario, evento: eventoId, metodo: pedido.method });
        if (perderResposta) {
          perderResposta = false;
          throw new Error("Resposta sintética perdida.");
        }
        return pedido.method === "DELETE"
          ? new Response(null, { status: 204 })
          : Response.json(gravado);
      }
      if (pedido.method !== "GET") return new Response(null, { status: 404 });
      const caminhoInstancias =
        /^\/calendar\/v3\/calendars\/([^/]+)\/events\/([^/]+)\/instances$/.exec(url.pathname);
      if (caminhoInstancias?.[1] && caminhoInstancias[2]) {
        if (!dados.escopos.includes(ESCOPO_DE_EVENTOS_GOOGLE))
          return new Response(null, { status: 403 });
        const lista = instancias?.(
          dados.identidade.id,
          decodeURIComponent(caminhoInstancias[1]),
          decodeURIComponent(caminhoInstancias[2]),
        );
        if (!lista) return new Response(null, { status: 503 });
        const desde = Date.parse(url.searchParams.get("timeMin") ?? "");
        const limite = Number(url.searchParams.get("maxResults"));
        if (!Number.isFinite(desde) || !Number.isInteger(limite) || limite < 1 || limite > 250)
          return new Response(null, { status: 400 });
        const fim = (evento: Record<string, unknown>) => {
          const ponto = evento.end;
          if (!ponto || typeof ponto !== "object" || Array.isArray(ponto)) return Number.NaN;
          const campos = ponto as Record<string, unknown>;
          const texto = campos.dateTime ?? campos.date;
          return typeof texto === "string" ? Date.parse(texto) : Number.NaN;
        };
        if (lista.some((item) => item.status !== "cancelled" && !Number.isFinite(fim(item))))
          return new Response(null, { status: 503 });
        const encontrada = lista
          .filter((item) => item.status !== "cancelled" && fim(item) >= desde)
          .sort((a, b) => fim(a) - fim(b))
          .slice(0, limite);
        const chave = chaveDaAgenda(dados.identidade.id, decodeURIComponent(caminhoInstancias[1]));
        const lidas = ocorrenciasLidas.get(chave) ?? new Map<string, Record<string, unknown>>();
        for (const item of encontrada)
          if (typeof item.id === "string") lidas.set(item.id, structuredClone(item));
        ocorrenciasLidas.set(chave, lidas);
        return Response.json({ items: encontrada });
      }
      const caminho = /^\/calendar\/v3\/calendars\/([^/]+)\/events$/.exec(url.pathname);
      if (!caminho?.[1]) return new Response(null, { status: 404 });
      if (!dados.escopos.includes(ESCOPO_DE_EVENTOS_GOOGLE))
        return new Response(null, { status: 403 });
      const identidade = dados.identidade.id;
      const calendario = decodeURIComponent(caminho[1]);
      const pagina = url.searchParams.get("pageToken");
      let restantes: Record<string, unknown>[];
      let atual: Record<string, unknown>[];
      let cursor: string;
      if (pagina) {
        const guardada = paginas.get(pagina);
        if (!guardada || guardada.identidade !== identidade || guardada.calendario !== calendario)
          return new Response(null, { status: 400 });
        ({ dados: atual, restante: restantes, cursor } = guardada);
      } else {
        atual = eventosAtuais(identidade, calendario);
        const anterior = url.searchParams.get("syncToken");
        const salvo = anterior ? cursores.get(anterior) : null;
        if (
          anterior &&
          (!salvo || salvo.identidade !== identidade || salvo.calendario !== calendario)
        )
          return new Response(null, { status: 410 });
        const porId = new Map(atual.map((item) => [item.id, item]));
        const antigos = new Map(salvo?.dados.map((item) => [item.id, item]) ?? []);
        restantes = salvo
          ? [
              ...atual.filter(
                (item) => JSON.stringify(item) !== JSON.stringify(antigos.get(item.id)),
              ),
              ...salvo.dados
                .filter((item) => !porId.has(item.id))
                .map((item) => ({ id: item.id, status: "cancelled" })),
            ]
          : atual;
        cursor = `cursor-sintetico-${++sequencia}`;
      }
      const itens = restantes.slice(0, tamanhoPagina);
      const resto = restantes.slice(tamanhoPagina);
      if (resto.length) {
        const proxima = `pagina-sintetica-${++sequencia}`;
        paginas.set(proxima, { identidade, calendario, dados: atual, cursor, restante: resto });
        return Response.json({ items: itens, nextPageToken: proxima });
      }
      cursores.set(cursor, { identidade, calendario, dados: atual });
      return Response.json({ items: itens, nextSyncToken: cursor });
    },
  };
}
