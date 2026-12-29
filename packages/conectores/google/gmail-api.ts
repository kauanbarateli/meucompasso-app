import { setTimeout as pausar } from "node:timers/promises";
import {
  type AnexoDoGmail,
  type FiltroDoGmail,
  LIMITE_DA_PESQUISA_GMAIL,
  type MensagemDoGmail,
  RecusaDoGmail,
  type TransporteDoGmail,
} from "./gmail.ts";

/**
 * A leitura pela API do Gmail, com o mesmo contrato do simulador. Só lê: não marca como lida, não
 * muda rótulo e nunca baixa o conteúdo de um anexo.
 */
const API = "https://gmail.googleapis.com/gmail/v1/users/me/messages";
/** Teto de uma resposta lida na memória. O anexo não vem nela: o Google manda o identificador. */
const TETO_DA_RESPOSTA = 5_000_000;
/** O corpo que o Google manda à parte só é buscado até este tamanho. */
const TETO_DO_CORPO = 1_000_000;
const CORPO_GRANDE = "O corpo desta mensagem é grande demais para mostrar aqui. Abra-a no Gmail.";
/** Os dois motivos de 403 que passam sozinhos; o limite do dia não passa dentro de um pedido. */
const MOTIVOS_DE_LIMITE = ["rateLimitExceeded", "userRateLimitExceeded"];
const ESPERAS_MS = [1_000, 2_000];
const SIMULTANEAS = 5;

type Registro = Record<string, unknown>;
const registro = (valor: unknown): Registro =>
  valor && typeof valor === "object" && !Array.isArray(valor) ? (valor as Registro) : {};
const lista = (valor: unknown): Registro[] => (Array.isArray(valor) ? valor.map(registro) : []);
const texto = (valor: unknown) => (typeof valor === "string" ? valor : "");

export const GRANDE = Symbol("resposta grande demais");

export async function jsonComTeto(resposta: Response): Promise<unknown> {
  if (!resposta.body) return null;
  const leitor = resposta.body.getReader();
  const partes: Uint8Array[] = [];
  let tamanho = 0;
  for (;;) {
    const { value, done } = await leitor.read();
    if (done) break;
    tamanho += value.byteLength;
    if (tamanho > TETO_DA_RESPOSTA) {
      await leitor.cancel();
      return GRANDE;
    }
    partes.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(partes).toString("utf8"));
  } catch {
    return null;
  }
}

export function decodificar(bytes: Uint8Array, charset: string) {
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

/** O Gmail costuma entregar o corpo já em UTF-8, ainda com o nome da codificação antiga. */
export function decodificarCorpo(bytes: Uint8Array, charset = "utf-8") {
  // Estas duas passariam por UTF-8 sem erro e sairiam trocadas.
  if (!/^(utf-16|iso-2022)/i.test(charset)) {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      // Não é UTF-8: vale o que a mensagem declara.
    }
  }
  return decodificar(bytes, charset);
}

/** Palavras codificadas de cabeçalho (RFC 2047), caso cheguem sem decodificar. */
export function cabecalhoLegivel(valor: string) {
  return valor
    .replace(/\?=\s+(?==\?)/g, "?=")
    .replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_, charset: string, modo: string, dado) => {
      const bytes =
        modo.toUpperCase() === "B"
          ? Buffer.from(String(dado), "base64")
          : Buffer.from(
              String(dado)
                .replace(/_/g, " ")
                .replace(/=([0-9A-Fa-f]{2})/g, (_, hexa) =>
                  String.fromCharCode(Number.parseInt(hexa, 16)),
                ),
              "latin1",
            );
      return decodificar(bytes, charset.split("*")[0] as string);
    });
}

export const cabecalho = (parte: Registro, nome: string) =>
  texto(lista(parte.headers).find((item) => texto(item.name).toLowerCase() === nome)?.value);

/** Só os endereços: é com eles que a resposta é montada e que a própria conta é reconhecida. */
export function enderecos(valor: string) {
  return (
    valor
      // As aspas sem fecho vão até o fim: falhar ali custaria o quadrado do tamanho do cabeçalho.
      .replace(/"(?:[^"\\]|\\[\s\S])*(?:"|\\?$)/g, "")
      .split(",")
      .map((parte) => (/<([^<>]*)>/.exec(parte)?.[1] ?? parte).trim())
      .filter((endereco) => /^[^\s@<>;:]+@[^\s@<>;:]+$/.test(endereco))
  );
}

/** As partes com nome de arquivo são anexos; das outras, interessam o texto e o HTML. */
export function separar(payload: Registro) {
  const corpos: Registro[] = [];
  const anexos: AnexoDoGmail[] = [];
  const visitar = (parte: Registro, nivel: number) => {
    if (nivel > 20) return;
    const nome = texto(parte.filename);
    const corpo = registro(parte.body);
    if (nome) {
      anexos.push({
        id: texto(corpo.attachmentId) || texto(parte.partId),
        nome: cabecalhoLegivel(nome),
        tipo: texto(parte.mimeType) || "application/octet-stream",
        tamanho: Number(corpo.size) || 0,
        linkDoDrive: null,
      });
      return;
    }
    if (parte.mimeType === "text/plain" || parte.mimeType === "text/html") corpos.push(parte);
    for (const filha of lista(parte.parts)) visitar(filha, nivel + 1);
  };
  visitar(payload, 0);
  return { corpos, anexos };
}

function resumo(id: string, mensagem: Registro) {
  const payload = registro(mensagem.payload);
  const momento = Number(mensagem.internalDate);
  return {
    id,
    assunto: cabecalhoLegivel(cabecalho(payload, "subject")),
    remetente: cabecalhoLegivel(cabecalho(payload, "from")),
    // O instante: quem mostra é que sabe o dia no fuso da pessoa.
    data: Number.isFinite(momento) && momento > 0 ? new Date(momento).toISOString() : "",
    anexos: separar(payload).anexos,
  };
}

function metadadosDeResposta(mensagem: Registro) {
  const payload = registro(mensagem.payload);
  const identificador = /<[^<>\s]+>/.exec(cabecalho(payload, "message-id"))?.[0];
  const from = enderecos(cabecalho(payload, "from"))[0];
  const conversa = texto(mensagem.threadId);
  if (!identificador || !from || !conversa) return undefined;
  return {
    conversa,
    messageId: identificador,
    referencias: (cabecalho(payload, "references").match(/<[^<>\s]+>/g) ?? []).slice(-49),
    replyTo: enderecos(cabecalho(payload, "reply-to")),
    from,
    to: enderecos(cabecalho(payload, "to")),
    cc: enderecos(cabecalho(payload, "cc")),
  };
}

/** A pesquisa da pessoa vai entre aspas: não vira operador do Gmail. */
function consulta(filtro: FiltroDoGmail) {
  const aspas = (valor: string) => `"${valor.replace(/"/g, " ").trim()}"`;
  const depois = filtro.limites?.desde
    ? String(filtro.limites.desde - 1)
    : filtro.depois?.replaceAll("-", "/");
  const antes = filtro.limites?.ate
    ? String(filtro.limites.ate)
    : filtro.antes?.replaceAll("-", "/");
  return [
    filtro.texto && aspas(filtro.texto),
    filtro.remetente && `from:${aspas(filtro.remetente)}`,
    depois && `after:${depois}`,
    antes && `before:${antes}`,
    filtro.comAnexo && "has:attachment",
  ]
    .filter(Boolean)
    .join(" ");
}

export function transporteDoGmailDoGoogle(
  transportar: (pedido: Request) => Promise<Response>,
  esperar: (ms: number, sinal: AbortSignal) => Promise<unknown> = (ms, signal) =>
    pausar(ms, undefined, { signal }),
): TransporteDoGmail {
  /** `null` quando não existe; `GRANDE` quando passa do teto. Recusa e falha lançam. */
  async function pedir(acesso: string, url: string, sinal: AbortSignal) {
    for (let tentativa = 0; ; tentativa++) {
      sinal.throwIfAborted();
      const resposta = await transportar(
        new Request(url, {
          headers: { authorization: `Bearer ${acesso}` },
          redirect: "error",
          signal: sinal,
        }),
      );
      if (resposta.status === 404) return null;
      const corpo = await jsonComTeto(resposta);
      if (resposta.ok) {
        if (corpo === GRANDE) return GRANDE;
        if (!corpo) throw new Error("Resposta inválida do Gmail.");
        return registro(corpo);
      }
      if (resposta.status === 401) throw new RecusaDoGmail("reconectar");
      const erro = registro(registro(corpo).error);
      const motivos = lista(erro.errors).map((e) => texto(e.reason));
      // API não ativada no projeto: autorizar de novo não resolveria.
      const desativada =
        motivos.includes("accessNotConfigured") ||
        lista(erro.details).some((d) => d.reason === "SERVICE_DISABLED");
      if (resposta.status === 403 && desativada) throw new RecusaDoGmail("api_desativada");
      const limite =
        resposta.status === 429 ||
        (resposta.status === 403 && motivos.some((m) => MOTIVOS_DE_LIMITE.includes(m)));
      if (!limite) {
        if (resposta.status === 403 && !motivos.includes("dailyLimitExceeded"))
          throw new RecusaDoGmail("sem_permissao");
        throw new Error("O Gmail não respondeu.");
      }
      const espera = ESPERAS_MS[tentativa];
      if (espera === undefined) throw new Error("O Gmail pediu para esperar.");
      await esperar(espera, sinal);
    }
  }

  /** A mensagem inteira; grande demais, só os cabeçalhos, e `grande` avisa. */
  async function mensagem(acesso: string, id: string, sinal: AbortSignal) {
    const url = `${API}/${encodeURIComponent(id)}`;
    const inteira = await pedir(acesso, `${url}?format=full`, sinal);
    if (inteira === null) return null;
    if (inteira !== GRANDE) return { dados: inteira, grande: false };
    const cabecalhos = await pedir(acesso, `${url}?format=metadata`, sinal);
    return cabecalhos === null || cabecalhos === GRANDE
      ? null
      : { dados: cabecalhos, grande: true };
  }

  /** `null`: maior que o teto, e nada foi baixado. */
  async function corpoDaParte(acesso: string, id: string, parte: Registro, sinal: AbortSignal) {
    const corpo = registro(parte.body);
    let dado = texto(corpo.data);
    const aParte = texto(corpo.attachmentId);
    if (!dado && aParte) {
      if (!(Number(corpo.size) <= TETO_DO_CORPO)) return null;
      const url = `${API}/${encodeURIComponent(id)}/attachments/${encodeURIComponent(aParte)}`;
      const recebido = await pedir(acesso, url, sinal);
      if (recebido === GRANDE) return null;
      dado = texto(recebido?.data);
    }
    const charset = /charset="?([\w.:-]+)/i.exec(cabecalho(parte, "content-type"))?.[1];
    return decodificarCorpo(Buffer.from(dado, "base64url"), charset);
  }

  return {
    async procurar(acesso, filtro, sinal) {
      const url = new URL(API);
      url.searchParams.set("maxResults", String(LIMITE_DA_PESQUISA_GMAIL));
      const q = consulta(filtro);
      if (q) url.searchParams.set("q", q);
      const pagina = await pedir(acesso, url.href, sinal);
      if (pagina === null || pagina === GRANDE) throw new Error("O Gmail não respondeu.");
      const ids = lista(pagina.messages)
        .slice(0, LIMITE_DA_PESQUISA_GMAIL)
        .map((item) => texto(item.id))
        .filter(Boolean);
      const achadas: ReturnType<typeof resumo>[] = [];
      for (let i = 0; i < ids.length; i += SIMULTANEAS) {
        const lote = await Promise.all(
          ids.slice(i, i + SIMULTANEAS).map(async (id) => {
            const lida = await mensagem(acesso, id, sinal);
            return lida && resumo(id, lida.dados);
          }),
        );
        for (const item of lote) if (item) achadas.push(item);
      }
      return achadas;
    },

    async abrir(acesso, id, sinal): Promise<MensagemDoGmail | null> {
      const lida = await mensagem(acesso, id, sinal);
      if (!lida) return null;
      const { corpos } = separar(registro(lida.dados.payload));
      let grande = lida.grande;
      const juntar = async (tipo: string) => {
        const partes: string[] = [];
        for (const parte of corpos.filter((c) => c.mimeType === tipo)) {
          const corpo = await corpoDaParte(acesso, id, parte, sinal);
          if (corpo === null) grande = true;
          else if (corpo) partes.push(corpo);
        }
        return partes.join("\n\n");
      };
      const simples = await juntar("text/plain");
      // O HTML só interessa quando não há texto simples, como na tela de hoje.
      const html = simples ? "" : await juntar("text/html");
      const resposta = metadadosDeResposta(lida.dados);
      return {
        ...resumo(id, lida.dados),
        texto: simples || (!html && grande ? CORPO_GRANDE : ""),
        html: html || null,
        ...(resposta && { resposta }),
      };
    },
  };
}
