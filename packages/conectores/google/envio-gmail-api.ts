import { randomUUID } from "node:crypto";
import {
  DOMINIO_SINTETICO,
  type EmailSintetico,
  type EnvioAConferir,
  type TransporteDeEnvioGmail,
} from "./envio-gmail.ts";
import { cabecalho, cabecalhoLegivel, decodificarCorpo, enderecos, separar } from "./gmail-api.ts";

/**
 * O envio pela API do Gmail. Cada chamada de `enviar` faz um único pedido e nunca o repete: o que
 * não tem resposta clara lança, e a operação fica por conferir.
 */
const API = "https://gmail.googleapis.com/gmail/v1/users/me/messages";
const ENVIO =
  "https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=multipart";
const MOTIVOS_DE_LIMITE = ["rateLimitExceeded", "userRateLimitExceeded", "dailyLimitExceeded"];
/** A janela em que o envio deste pedido pode ter chegado ao Gmail, em torno da chamada. */
const ANTES_MS = 60_000;
const DEPOIS_MS = 10 * 60_000;
const CANDIDATAS = 10;

const emLinhas = (bytes: Uint8Array) =>
  Buffer.from(bytes).toString("base64").replace(/.{76}/g, "$&\r\n");

/** Cabeçalho com acento vira palavra codificada (RFC 2047), sem partir um caractere. */
function cabecalhoCodificado(valor: string) {
  // Com `=?` no meio, o destinatário leria outra coisa no lugar do que foi confirmado.
  if (/^[\x20-\x7e]*$/.test(valor) && !valor.includes("=?")) return valor;
  const pedacos = [""];
  for (const caractere of valor) {
    const junto = `${pedacos.at(-1)}${caractere}`;
    if (Buffer.byteLength(junto) > 45) pedacos.push(caractere);
    else pedacos[pedacos.length - 1] = junto;
  }
  return pedacos.map((p) => `=?UTF-8?B?${Buffer.from(p).toString("base64")}?=`).join("\r\n ");
}

/** O nome do arquivo vai duas vezes: simples para quem é antigo, e exato (RFC 2231). */
function nomeDoAnexo(nome: string) {
  const simples = nome.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const exato = encodeURIComponent(nome).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${simples}";\r\n filename*=UTF-8''${exato}`;
}

/** A mensagem em RFC 2822. Sem `From`: o Gmail põe o da conta que envia. */
function mime(mensagem: EmailSintetico) {
  const cabecalhos = [
    `To: ${mensagem.para.join(",\r\n ")}`,
    ...(mensagem.cc.length ? [`Cc: ${mensagem.cc.join(",\r\n ")}`] : []),
    `Subject: ${cabecalhoCodificado(mensagem.assunto)}`,
    // Sem o domínio da conta, o Gmail escolhe o identificador: um domínio inventado pesa no spam.
    ...(mensagem.messageId.endsWith(`@${DOMINIO_SINTETICO}>`)
      ? []
      : [`Message-ID: ${mensagem.messageId}`]),
    ...(mensagem.referencia ? [`In-Reply-To: ${mensagem.referencia}`] : []),
    ...(mensagem.referencias.length ? [`References: ${mensagem.referencias.join("\r\n ")}`] : []),
    "MIME-Version: 1.0",
  ];
  const texto = [
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    emLinhas(Buffer.from(mensagem.texto.replace(/\r\n?|\n/g, "\r\n"))),
  ];
  if (!mensagem.anexos.length) return [...cabecalhos, ...texto].join("\r\n");
  const limite = `parte-${randomUUID()}`;
  return [
    ...cabecalhos,
    `Content-Type: multipart/mixed; boundary="${limite}"`,
    "",
    `--${limite}`,
    ...texto,
    ...mensagem.anexos.flatMap(({ metadados, bytes }) => [
      `--${limite}`,
      `Content-Type: ${
        /^[\w.+-]+\/[\w.+-]+$/.test(metadados.tipo) ? metadados.tipo : "application/octet-stream"
      }`,
      "Content-Transfer-Encoding: base64",
      `Content-Disposition: ${nomeDoAnexo(metadados.nome)}`,
      "",
      emLinhas(bytes),
    ]),
    `--${limite}--`,
    "",
  ].join("\r\n");
}

type Registro = Record<string, unknown>;
const registro = (valor: unknown): Registro =>
  valor && typeof valor === "object" && !Array.isArray(valor) ? (valor as Registro) : {};

const mesmos = (um: readonly string[], outro: readonly string[]) => {
  const ordenar = (itens: readonly string[]) => itens.map((i) => i.toLowerCase()).sort();
  return JSON.stringify(ordenar(um)) === JSON.stringify(ordenar(outro));
};
const semFim = (texto: string) => texto.replace(/\r\n?/g, "\n").replace(/(?<!\n)\n+$/, "");

/**
 * A candidata é este pedido só quando tudo o que ele mandaria está nela, e nada além: a hora, a
 * conversa, os destinatários, o assunto, o texto, os anexos, e sem HTML nem cópia oculta.
 */
async function ehOPedido(
  candidata: Registro,
  esperada: EnvioAConferir,
  buscarCorpo: (anexo: string) => Promise<string>,
) {
  const momento = Number(candidata.internalDate);
  const payload = registro(candidata.payload);
  const identificador = cabecalho(payload, "message-id");
  const { corpos, anexos } = separar(payload);
  if (
    !(momento >= esperada.chamadoEm - ANTES_MS && momento <= esperada.chamadoEm + DEPOIS_MS) ||
    !(candidata.labelIds as unknown[] | undefined)?.includes("SENT") ||
    (esperada.conversa !== null && candidata.threadId !== esperada.conversa) ||
    // Outro pedido nosso, se o Gmail mantiver os identificadores.
    (identificador.startsWith("<mc-") && identificador !== esperada.messageId) ||
    !mesmos(enderecos(cabecalho(payload, "to")), esperada.para) ||
    !mesmos(enderecos(cabecalho(payload, "cc")), esperada.cc) ||
    cabecalho(payload, "bcc") !== "" ||
    cabecalhoLegivel(cabecalho(payload, "subject")).trim() !== esperada.assunto.trim() ||
    corpos.length !== 1 ||
    corpos[0]?.mimeType !== "text/plain" ||
    !mesmos(
      anexos.map((a) => `${a.tamanho} ${a.nome}`),
      esperada.anexos.map((a) => `${a.tamanho} ${a.nome}`),
    )
  )
    return false;
  const corpo = registro(corpos[0]?.body);
  let dado = typeof corpo.data === "string" ? corpo.data : "";
  if (!dado && typeof corpo.attachmentId === "string") dado = await buscarCorpo(corpo.attachmentId);
  const charset = /charset="?([\w.:-]+)/i.exec(
    cabecalho(corpos[0] as Registro, "content-type"),
  )?.[1];
  const texto = decodificarCorpo(Buffer.from(dado, "base64url"), charset);
  return semFim(texto) === semFim(esperada.texto);
}

export function transporteDeEnvioGmailDoGoogle(
  transportar: (pedido: Request) => Promise<Response>,
): TransporteDeEnvioGmail {
  async function motivos(resposta: Response) {
    const corpo = (await resposta.json().catch(() => null)) as {
      error?: { errors?: { reason?: unknown }[] };
    } | null;
    return (corpo?.error?.errors ?? []).map((e) => String(e?.reason));
  }

  return {
    async enviar(acesso, mensagem, sinal) {
      const limite = `envio-${randomUUID()}`;
      // O envio por upload aceita os anexos no tamanho que o aplicativo permite.
      const corpo = [
        `--${limite}`,
        "Content-Type: application/json; charset=UTF-8",
        "",
        JSON.stringify(mensagem.conversa ? { threadId: mensagem.conversa } : {}),
        `--${limite}`,
        "Content-Type: message/rfc822",
        "",
        mime(mensagem),
        `--${limite}--`,
        "",
      ].join("\r\n");
      const resposta = await transportar(
        new Request(ENVIO, {
          method: "POST",
          headers: {
            authorization: `Bearer ${acesso}`,
            "content-type": `multipart/related; boundary=${limite}`,
          },
          body: corpo,
          redirect: "error",
          signal: sinal,
        }),
      );
      if (resposta.ok) {
        await resposta.body?.cancel().catch(() => {});
        return "feito";
      }
      const { status } = resposta;
      const porque = await motivos(resposta);
      if (status === 429 || (status === 403 && porque.some((m) => MOTIVOS_DE_LIMITE.includes(m))))
        return "limite_de_uso";
      if (status === 401) return "credencial_recusada";
      if (status === 403) return "sem_permissao";
      if (status === 400 || status === 413) return "recusada";
      // Um 5xx, ou o que não se conhece, pode ter entregue: não se afirma nada.
      throw new Error("Envio sem resposta conhecida.");
    },

    async procurarEnviada(acesso, messageId, sinal, igual) {
      async function ler(caminho: string, parametros: Record<string, string>) {
        const url = new URL(`${API}${caminho}`);
        for (const [nome, valor] of Object.entries(parametros)) url.searchParams.set(nome, valor);
        const resposta = await transportar(
          new Request(url, {
            headers: { authorization: `Bearer ${acesso}` },
            redirect: "error",
            signal: sinal,
          }),
        );
        if (!resposta.ok) throw new Error("Não foi possível conferir o envio.");
        return registro(await resposta.json());
      }
      const ids = (pagina: Registro) =>
        (Array.isArray(pagina.messages) ? pagina.messages : []).map((m) => String(registro(m).id));

      const peloIdentificador = await ler("", {
        q: `rfc822msgid:${messageId.replace(/^<|>$/g, "")}`,
        maxResults: "1",
        // Apagada depois de sair, ela continua tendo saído.
        includeSpamTrash: "true",
      });
      if (ids(peloIdentificador).length > 0) return true;
      if (!igual) return false;

      // O Gmail pode trocar o identificador: procura entre as enviadas, pela hora e pelo conteúdo.
      const segundos = (ms: number) => String(Math.floor(ms / 1000));
      const pagina = await ler("", {
        q: `in:sent to:${igual.para[0]} after:${segundos(igual.chamadoEm - ANTES_MS)} before:${segundos(igual.chamadoEm + DEPOIS_MS)}`,
        maxResults: String(CANDIDATAS),
      });
      // Com mais candidatas do que cabem, não dá para saber se a certa é uma só.
      if (pagina.nextPageToken) return false;
      let iguais = 0;
      for (const id of ids(pagina)) {
        const caminho = `/${encodeURIComponent(id)}`;
        const candidata = await ler(caminho, { format: "full" });
        const buscarCorpo = async (anexo: string) =>
          String((await ler(`${caminho}/attachments/${encodeURIComponent(anexo)}`, {})).data ?? "");
        if (await ehOPedido(candidata, igual, buscarCorpo)) iguais++;
      }
      // Duas iguais: uma pode ser de outro envio, e não se escolhe.
      return iguais === 1;
    },
  };
}
