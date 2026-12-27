/** Adaptação à operação confirmada. O transporte é o do simulador ou o de `envio-gmail-api.ts`. */
import { createHash } from "node:crypto";
import type { Conector, PedidoExterno } from "../operacao.ts";

export const ESCOPO_DE_ENVIO_GMAIL = "https://www.googleapis.com/auth/gmail.send";
export const PERMISSAO_DE_ENVIO_GMAIL = "enviar_gmail";
export const PERMISSAO_DE_LEITURA_GMAIL = "consultar_gmail";
export interface AnexoConfirmado {
  id: string;
  versao: string;
  nome: string;
  tamanho: number;
  tipo: string;
  sha256: string;
}
export interface EmailSintetico {
  messageId: string;
  para: readonly string[];
  cc: readonly string[];
  assunto: string;
  texto: string;
  conversa: string | null;
  referencia: string | null;
  referencias: readonly string[];
  anexos: readonly { metadados: AnexoConfirmado; bytes: Uint8Array }[];
}
/** `limite_de_uso` e `recusada` afirmam que nada foi enviado; na dúvida, o transporte lança. */
export type DesfechoDoEnvio = "feito" | "sem_permissao" | "limite_de_uso" | "recusada";
export interface TransporteDeEnvioGmail {
  enviar(acesso: string, mensagem: EmailSintetico, sinal: AbortSignal): Promise<DesfechoDoEnvio>;
  procurarEnviada(acesso: string, messageId: string, sinal: AbortSignal): Promise<boolean>;
}
class AnexoNaoConferivel extends Error {}

const endereco = (texto: string) =>
  texto.length <= 254 && /^[^\s<>@,;\r\n]+@[^\s<>@,;\r\n]+\.[^\s<>@,;\r\n]+$/.test(texto);
function mensagemDe(
  pedido: PedidoExterno,
): Omit<EmailSintetico, "anexos"> & { anexos: AnexoConfirmado[] } {
  if (!/^[A-Za-z0-9_-]{16,100}$/.test(pedido.chave)) throw new Error("Pedido inválido.");
  const campos = new Map<string, string | null>();
  const permitidos = new Set([
    "para",
    "cc",
    "assunto",
    "texto",
    "conversa",
    "referencia",
    "referencias",
    "anexos",
  ]);
  for (const item of pedido.mudancas) {
    if (!permitidos.has(item.campo) || campos.has(item.campo)) throw new Error("Pedido inválido.");
    campos.set(item.campo, item.depois);
  }
  function lista(campo: string): string[] {
    const valor: unknown = JSON.parse(campos.get(campo) ?? "[]");
    if (
      !Array.isArray(valor) ||
      valor.length > 50 ||
      !valor.every((item) => typeof item === "string" && endereco(item))
    )
      throw new Error("Destinatários inválidos.");
    return valor;
  }
  const para = lista("para");
  const cc = lista("cc");
  const assunto = campos.get("assunto") ?? "";
  const texto = campos.get("texto") ?? "";
  const conversa = campos.get("conversa") ?? null;
  const referencia = campos.get("referencia") ?? null;
  let anexos: unknown;
  try {
    anexos = JSON.parse(campos.get("anexos") ?? "[]");
  } catch {
    throw new AnexoNaoConferivel();
  }
  const referencias: unknown = JSON.parse(campos.get("referencias") ?? "[]");
  const messageIdValido = (valor: string) =>
    valor.length <= 998 && /^<[^\s<>@]+@[^\s<>@]+>$/.test(valor);
  if (Array.isArray(anexos) && anexos.length > 30) throw new Error("Mensagem inválida.");
  if (
    !Array.isArray(anexos) ||
    !anexos.every(
      (a) =>
        a &&
        typeof a === "object" &&
        typeof a.id === "string" &&
        /^[0-9a-f-]{36}$/i.test(a.id) &&
        typeof a.versao === "string" &&
        /^[0-9a-f-]{36}$/i.test(a.versao) &&
        typeof a.nome === "string" &&
        a.nome.length > 0 &&
        a.nome.length <= 255 &&
        !/[\r\n\p{Cc}]/u.test(a.nome) &&
        Number.isSafeInteger(a.tamanho) &&
        a.tamanho > 0 &&
        typeof a.tipo === "string" &&
        a.tipo.length <= 255 &&
        !/[\r\n\p{Cc}]/u.test(a.tipo) &&
        typeof a.sha256 === "string" &&
        /^[a-f0-9]{64}$/.test(a.sha256),
    )
  )
    throw new AnexoNaoConferivel();
  if (new Set(anexos.map((a) => a.id)).size !== anexos.length) throw new AnexoNaoConferivel();
  if (
    anexos.reduce((soma, a) => soma + a.tamanho, 0) > 15_000_000 ||
    !Array.isArray(referencias) ||
    referencias.length > 50 ||
    !referencias.every((item) => typeof item === "string" && messageIdValido(item)) ||
    (!referencia && referencias.length > 0) ||
    !para.length ||
    assunto.length > 300 ||
    /[\r\n\p{Cc}]/u.test(assunto) ||
    texto.length > 50_000 ||
    (conversa !== null && !/^[A-Za-z0-9_-]{1,200}$/.test(conversa)) ||
    (referencia !== null && !messageIdValido(referencia)) ||
    Boolean(conversa) !== Boolean(referencia)
  )
    throw new Error("Mensagem inválida.");
  return {
    messageId: `<mc-${pedido.chave}@exemplo.invalid>`,
    para,
    cc,
    assunto,
    texto,
    conversa,
    referencia,
    anexos: anexos as AnexoConfirmado[],
    referencias: referencia
      ? [...referencias.filter((item) => item !== referencia), referencia]
      : [],
  };
}

export function criarConectorDeEnvioGmail(portas: {
  transporte: TransporteDeEnvioGmail;
  resolverAnexos?(
    titular: string,
    anexos: readonly AnexoConfirmado[],
    sinal: AbortSignal,
  ): Promise<readonly { metadados: AnexoConfirmado; bytes: Uint8Array }[]>;
  comAcesso(
    titular: string,
    conexao: string,
    permissao: string,
    usar: (acesso: string) => Promise<void>,
  ): Promise<boolean>;
}): Conector {
  return {
    provedor: "gmail_envio",
    // O Gmail não promete um prazo após o qual a ausência prove que não haverá entrega.
    gravaAteMs: null,
    async executar(pedido, sinal) {
      let mensagem: ReturnType<typeof mensagemDe>;
      try {
        mensagem = mensagemDe(pedido);
      } catch (erro) {
        return {
          situacao: "nao_enviado",
          motivo: erro instanceof AnexoNaoConferivel ? "anexo_indisponivel" : "mensagem_invalida",
        };
      }
      let anexos: Awaited<ReturnType<NonNullable<typeof portas.resolverAnexos>>> | undefined;
      try {
        anexos = mensagem.anexos.length
          ? await portas.resolverAnexos?.(pedido.titular, mensagem.anexos, sinal)
          : [];
        if (
          !anexos ||
          anexos.length !== mensagem.anexos.length ||
          anexos.some((anexo, indice) => {
            const visto = mensagem.anexos[indice];
            return (
              !visto ||
              Object.keys(visto).some(
                (chave) =>
                  visto[chave as keyof AnexoConfirmado] !==
                  anexo.metadados[chave as keyof AnexoConfirmado],
              ) ||
              anexo.bytes.length !== visto.tamanho ||
              createHash("sha256").update(anexo.bytes).digest("hex") !== visto.sha256
            );
          })
        )
          throw new Error("Anexos indisponíveis.");
        sinal.throwIfAborted();
      } catch {
        return { situacao: "nao_enviado", motivo: "anexo_indisponivel" };
      }
      if (!anexos) return { situacao: "nao_enviado", motivo: "anexo_indisponivel" };
      const pronta: EmailSintetico = { ...mensagem, anexos };
      const resposta: { valor: DesfechoDoEnvio } = { valor: "sem_permissao" };
      let iniciou = false;
      let chamou: boolean;
      try {
        chamou = await portas.comAcesso(
          pedido.titular,
          pedido.conta,
          PERMISSAO_DE_ENVIO_GMAIL,
          async (acesso) => {
            sinal.throwIfAborted();
            iniciou = true;
            resposta.valor = await portas.transporte.enviar(acesso, pronta, sinal);
          },
        );
      } catch (erro) {
        if (iniciou) throw erro;
        return { situacao: "sem_permissao" };
      }
      if (!chamou) return { situacao: "sem_permissao" };
      if (resposta.valor === "limite_de_uso")
        return { situacao: "limite_de_uso", esperarSegundos: 60 };
      if (resposta.valor === "recusada")
        return { situacao: "nao_enviado", motivo: "mensagem_invalida" };
      return { situacao: resposta.valor };
    },
    async conferir(pedido, sinal) {
      const mensagem = mensagemDe(pedido);
      let encontrada = false;
      try {
        const chamou = await portas.comAcesso(
          pedido.titular,
          pedido.conta,
          PERMISSAO_DE_LEITURA_GMAIL,
          async (acesso) => {
            encontrada = await portas.transporte.procurarEnviada(acesso, mensagem.messageId, sinal);
          },
        );
        return chamou && encontrada
          ? { situacao: "encontrado" }
          : { situacao: "nao_da_para_provar" };
      } catch {
        return { situacao: "nao_da_para_provar" };
      }
    },
  };
}
