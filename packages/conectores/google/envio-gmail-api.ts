import { randomUUID } from "node:crypto";
import type { EmailSintetico, TransporteDeEnvioGmail } from "./envio-gmail.ts";

/**
 * O envio pela API do Gmail. Cada chamada de `enviar` faz um único pedido e nunca o repete: o que
 * não tem resposta clara lança, e a operação fica por conferir.
 */
const API = "https://gmail.googleapis.com/gmail/v1/users/me/messages";
const ENVIO =
  "https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=multipart";
const MOTIVOS_DE_LIMITE = ["rateLimitExceeded", "userRateLimitExceeded", "dailyLimitExceeded"];

const emLinhas = (bytes: Uint8Array) =>
  Buffer.from(bytes).toString("base64").replace(/.{76}/g, "$&\r\n");

/** Cabeçalho com acento vira palavra codificada (RFC 2047), sem partir um caractere. */
function cabecalhoCodificado(valor: string) {
  if (/^[\x20-\x7e]*$/.test(valor)) return valor;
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
    `Message-ID: ${mensagem.messageId}`,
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
      if (status === 401 || status === 403) return "sem_permissao";
      if (status === 400 || status === 413) return "recusada";
      // Um 5xx, ou o que não se conhece, pode ter entregue: não se afirma nada.
      throw new Error("Envio sem resposta conhecida.");
    },

    async procurarEnviada(acesso, messageId, sinal) {
      const url = new URL(API);
      url.searchParams.set("q", `rfc822msgid:${messageId.replace(/^<|>$/g, "")}`);
      url.searchParams.set("maxResults", "1");
      // Apagada depois de sair, ela continua tendo saído.
      url.searchParams.set("includeSpamTrash", "true");
      const resposta = await transportar(
        new Request(url, {
          headers: { authorization: `Bearer ${acesso}` },
          redirect: "error",
          signal: sinal,
        }),
      );
      if (!resposta.ok) throw new Error("Não foi possível conferir o envio.");
      const { messages } = (await resposta.json()) as { messages?: unknown };
      return Array.isArray(messages) && messages.length > 0;
    },
  };
}
