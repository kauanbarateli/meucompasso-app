/** Transporte da Agenda usado exclusivamente pelo ciclo de operação confirmada. */
import type { Conector, PedidoExterno, RespostaExterna } from "../operacao.ts";

const API = "https://www.googleapis.com/calendar/v3";
type Destino = { calendario: string; evento: string; avisar: boolean };
const ESPERAR: RespostaExterna = { situacao: "limite_de_uso", esperarSegundos: 60 };
/** Falhou antes de gravar: nada ficou em dúvida, e a proposta volta para quem confirmou. */
const SEM_RESPOSTA: RespostaExterna = {
  situacao: "limite_de_uso",
  esperarSegundos: 60,
  semResposta: true,
};
const MOTIVOS_DE_LIMITE = [
  "rateLimitExceeded",
  "userRateLimitExceeded",
  "quotaExceeded",
  "dailyLimitExceeded",
];

/** O Google avisa o limite com 429, ou com 403 e o motivo no corpo, que não é falta de permissão. */
async function pediuEspera(resposta: Response) {
  if (resposta.status === 429) return true;
  if (resposta.status !== 403) return false;
  const corpo = (await resposta.json().catch(() => null)) as {
    error?: { errors?: { reason?: unknown }[] };
  } | null;
  const erros = corpo?.error?.errors;
  return Array.isArray(erros) && erros.some((e) => MOTIVOS_DE_LIMITE.includes(String(e?.reason)));
}
const registro = (valor: unknown): Record<string, unknown> => {
  if (!valor || typeof valor !== "object" || Array.isArray(valor))
    throw new Error("Resposta inválida da agenda.");
  return valor as Record<string, unknown>;
};
/** `null` quando a resposta veio quebrada. Só para leitura feita antes de gravar. */
const lido = async (resposta: Response) => {
  try {
    return registro(await resposta.json());
  } catch {
    return null;
  }
};
function destinoDoPedido(texto: string): Destino {
  let alvo: Record<string, unknown>;
  try {
    alvo = registro(JSON.parse(texto));
  } catch {
    throw new Error("Destino inválido da agenda.");
  }
  if (
    typeof alvo.calendario !== "string" ||
    !alvo.calendario ||
    typeof alvo.evento !== "string" ||
    !alvo.evento ||
    typeof alvo.avisar !== "boolean"
  )
    throw new Error("Destino inválido da agenda.");
  return { calendario: alvo.calendario, evento: alvo.evento, avisar: alvo.avisar };
}
function ponto(valor: string | null) {
  if (!valor) throw new Error("Horário inválido da agenda.");
  if (/^\d{4}-\d{2}-\d{2}$/.test(valor)) return { date: valor };
  if (
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(valor) &&
    Number.isFinite(Date.parse(valor))
  )
    return { dateTime: valor };
  throw new Error("Horário inválido da agenda.");
}
function valorAtual(evento: Record<string, unknown>, campo: string): string | null {
  if (campo === "title") return typeof evento.summary === "string" ? evento.summary : "";
  if (campo === "description")
    return typeof evento.description === "string" ? evento.description : "";
  if (campo === "location")
    return typeof evento[campo] === "string" ? (evento[campo] as string) : null;
  if (campo === "start" || campo === "end") {
    const p = registro(evento[campo]);
    return typeof p.date === "string" ? p.date : typeof p.dateTime === "string" ? p.dateTime : null;
  }
  if (campo === "all_day") return String(typeof registro(evento.start).date === "string");
  throw new Error("Campo não permitido na agenda.");
}
function corpo(mudancas: PedidoExterno["mudancas"]): Record<string, unknown> {
  const resultado: Record<string, unknown> = {};
  for (const { campo, antes, depois } of mudancas) {
    if (antes === depois) continue;
    if (campo === "title") {
      if (depois === null) throw new Error("Título inválido.");
      resultado.summary = depois;
    } else if (campo === "start" || campo === "end") {
      const novo = ponto(depois);
      const mudouTipo = antes !== null && /^\d{4}-\d{2}-\d{2}$/.test(antes) !== "date" in novo;
      resultado[campo] = mudouTipo
        ? { ...novo, ...("date" in novo ? { dateTime: null } : { date: null }) }
        : novo;
    } else if (campo === "location" || campo === "description") resultado[campo] = depois;
    else if (campo !== "all_day") throw new Error("Campo não permitido na agenda.");
  }
  if (
    mudancas.some(({ campo, antes, depois }) => campo === "all_day" && antes !== depois) &&
    (!resultado.start || !resultado.end)
  )
    throw new Error("Mudar dia inteiro exige início e fim.");
  return resultado;
}

export function criarConectorDaAgendaGoogle(portas: {
  transportar(pedido: Request): Promise<Response>;
  /** HMAC ligado ao titular, conexão e evento; nunca grava o texto anterior. */
  resumirDescricao?(titular: string, conexao: string, alvo: string, texto: string): string;
  comAcesso(
    titular: string,
    conexao: string,
    usar: (acesso: string) => Promise<void>,
  ): Promise<boolean>;
}): Conector {
  const { transportar, comAcesso } = portas;
  return {
    provedor: "google_agenda",
    // A origem não declara limite para conclusão após resposta perdida.
    gravaAteMs: null,
    async executar(pedido, sinal) {
      let resposta: RespostaExterna = { situacao: "sem_permissao" };
      if (!["agenda.criar", "agenda.editar", "agenda.excluir"].includes(pedido.tipo))
        throw new Error("Operação da agenda desconhecida.");
      const alvo = destinoDoPedido(pedido.alvo);
      await comAcesso(pedido.titular, pedido.conta, async (acesso) => {
        const headers = { authorization: `Bearer ${acesso}` };
        const ler = async (url: string) => {
          try {
            return await transportar(
              new Request(url, { headers, redirect: "error", signal: sinal }),
            );
          } catch {
            return new Response(null, { status: 503 });
          }
        };
        const calendario = await ler(
          `${API}/users/me/calendarList/${encodeURIComponent(alvo.calendario)}`,
        );
        // Credencial recusada se resolve renovando: fica em dúvida, e o texto da proposta fica.
        if (calendario.status === 401) throw new Error("Credencial do Google recusada.");
        if (await pediuEspera(calendario)) {
          resposta = ESPERAR;
          return;
        }
        if ([403, 404].includes(calendario.status)) return;
        if (!calendario.ok) {
          resposta = SEM_RESPOSTA;
          return;
        }
        const agenda = await lido(calendario);
        if (!agenda) {
          resposta = SEM_RESPOSTA;
          return;
        }
        if (agenda.accessRole !== "owner") return;
        const colecao = `${API}/calendars/${encodeURIComponent(alvo.calendario)}/events`;
        const url = `${colecao}/${encodeURIComponent(alvo.evento)}`;
        if (pedido.tipo === "agenda.criar") {
          if (!/^[a-v0-9]{5,1024}$/.test(alvo.evento))
            throw new Error("Identificador de evento inválido.");
          const dados = corpo(pedido.mudancas);
          if (!dados.summary || !dados.start || !dados.end) throw new Error("Evento incompleto.");
          const endereco = new URL(colecao);
          endereco.searchParams.set("sendUpdates", alvo.avisar ? "all" : "none");
          const criada = await transportar(
            new Request(endereco, {
              method: "POST",
              headers: { ...headers, "content-type": "application/json" },
              body: JSON.stringify({ ...dados, id: alvo.evento }),
              redirect: "error",
              signal: sinal,
            }),
          );
          if (criada.ok) {
            resposta = { situacao: "feito" };
            return;
          }
          if (criada.status === 401) throw new Error("Credencial do Google recusada.");
          if (await pediuEspera(criada)) {
            resposta = ESPERAR;
            return;
          }
          if (criada.status === 403) return;
          // Um identificador já existente pode ser o resultado de resposta perdida: não repetir.
          throw new Error("Criação da agenda sem resposta conhecida.");
        }
        const leitura = await ler(url);
        if (leitura.status === 401) throw new Error("Credencial do Google recusada.");
        if (await pediuEspera(leitura)) {
          resposta = ESPERAR;
          return;
        }
        if ([403, 404].includes(leitura.status)) return;
        if (!leitura.ok) {
          resposta = SEM_RESPOSTA;
          return;
        }
        const evento = await lido(leitura);
        if (!evento) {
          resposta = SEM_RESPOSTA;
          return;
        }
        if (evento.status === "cancelled") return;
        const organizador =
          evento.organizer && typeof evento.organizer === "object"
            ? registro(evento.organizer)
            : {};
        if (organizador.self !== true && evento.guestsCanModify !== true) return;
        const etag = typeof evento.etag === "string" ? evento.etag : null;
        if (!etag || !pedido.versaoObservada) throw new Error("Versão do evento ausente.");
        const camposAtuais = (fonte: Record<string, unknown>) =>
          Object.fromEntries(
            pedido.mudancas.map(({ campo }) => {
              const valor = valorAtual(fonte, campo);
              if (campo !== "description") return [campo, valor];
              if (!portas.resumirDescricao) throw new Error("Resumo da descrição indisponível.");
              return [
                campo,
                portas.resumirDescricao(pedido.titular, pedido.conta, pedido.alvo, valor ?? ""),
              ];
            }),
          );
        const atual = () => camposAtuais(evento);
        if (etag !== pedido.versaoObservada) {
          resposta = { situacao: "versao_mudou", versao: etag, atual: atual() };
          return;
        }
        const dados = pedido.tipo === "agenda.excluir" ? {} : corpo(pedido.mudancas);
        if (pedido.tipo !== "agenda.excluir" && !Object.keys(dados).length) {
          resposta = { situacao: "feito" };
          return;
        }
        const endereco = new URL(url);
        endereco.searchParams.set("sendUpdates", alvo.avisar ? "all" : "none");
        const gravada = await transportar(
          new Request(endereco, {
            method: pedido.tipo === "agenda.excluir" ? "DELETE" : "PATCH",
            headers: { ...headers, "content-type": "application/json", "if-match": etag },
            ...(pedido.tipo === "agenda.excluir" ? {} : { body: JSON.stringify(dados) }),
            redirect: "error",
            signal: sinal,
          }),
        );
        if (gravada.ok) {
          resposta = { situacao: "feito" };
          return;
        }
        if (gravada.status === 412) {
          const nova = await ler(url);
          if (!nova.ok) {
            // O 412 já disse que nada foi gravado.
            resposta = SEM_RESPOSTA;
            return;
          }
          const agora = await lido(nova);
          if (typeof agora?.etag !== "string") {
            resposta = SEM_RESPOSTA;
            return;
          }
          resposta = {
            situacao: "versao_mudou",
            versao: agora.etag,
            atual: camposAtuais(agora),
          };
          return;
        }
        if (gravada.status === 401) throw new Error("Credencial do Google recusada.");
        if (await pediuEspera(gravada)) {
          resposta = ESPERAR;
          return;
        }
        if ([403, 404].includes(gravada.status)) return;
        throw new Error("Escrita da agenda sem resposta conhecida.");
      });
      return resposta;
    },
    async conferir(pedido, sinal) {
      if (pedido.tipo !== "agenda.editar") return { situacao: "nao_da_para_provar" };
      const alvo = destinoDoPedido(pedido.alvo);
      let encontrado = false;
      await comAcesso(pedido.titular, pedido.conta, async (acesso) => {
        const url = `${API}/calendars/${encodeURIComponent(alvo.calendario)}/events/${encodeURIComponent(alvo.evento)}`;
        const lida = await transportar(
          new Request(url, {
            headers: { authorization: `Bearer ${acesso}` },
            redirect: "error",
            signal: sinal,
          }),
        );
        if (!lida.ok) return;
        const atual = registro(await lida.json());
        if (atual.status === "cancelled") return;
        encontrado = pedido.mudancas.every(({ campo, depois }) => {
          const valor = valorAtual(atual, campo);
          if (
            (campo === "start" || campo === "end") &&
            valor &&
            depois &&
            valor.includes("T") &&
            depois.includes("T")
          ) {
            const primeiro = Date.parse(valor),
              segundo = Date.parse(depois);
            return Number.isFinite(primeiro) && Number.isFinite(segundo) && primeiro === segundo;
          }
          return valor === depois;
        });
      });
      return encontrado ? { situacao: "encontrado" } : { situacao: "nao_da_para_provar" };
    },
  };
}
