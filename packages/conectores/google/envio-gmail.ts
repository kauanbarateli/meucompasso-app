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
/**
 * Fora `feito`, todos afirmam que nada foi enviado; na dúvida, o transporte lança. A credencial
 * recusada se resolve renovando, então não é o mesmo que faltar permissão.
 */
export type DesfechoDoEnvio =
  "feito" | "sem_permissao" | "credencial_recusada" | "limite_de_uso" | "recusada";
export interface TransporteDeEnvioGmail {
  enviar(acesso: string, mensagem: EmailSintetico, sinal: AbortSignal): Promise<DesfechoDoEnvio>;
  /** Com `igual`, quem perdeu o identificador pode provar o envio pelo conteúdo e pela hora. */
  procurarEnviada(
    acesso: string,
    messageId: string,
    sinal: AbortSignal,
    igual?: EnvioAConferir,
  ): Promise<boolean>;
}
export type EnvioAConferir = Omit<EmailSintetico, "anexos"> & {
  anexos: readonly AnexoConfirmado[];
  /** Quando a execução foi registrada, em milissegundos. */
  chamadoEm: number;
};
/** O identificador leva o domínio de quem envia; sem endereço, fica o sintético. */
export const DOMINIO_SINTETICO = "exemplo.invalid";
const dominioDe = (endereco: string | null) =>
  /^[^\s<>@,;]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i.exec(endereco ?? "")?.[1]?.toLowerCase() ??
  DOMINIO_SINTETICO;
/**
 * O anexo confirmado mudou ou sumiu: é o único erro de anexo que recusa de vez. Quem lê o
 * arquivo lança este; qualquer outro devolve a proposta, com o texto.
 */
export class AnexoNaoConferivel extends Error {}
/** Nada saiu e ninguém recusou: a proposta volta para quem confirmou. */
const DEVOLVIDA = { situacao: "limite_de_uso", esperarSegundos: 60, semResposta: true } as const;

const endereco = (texto: string) =>
  texto.length <= 254 && /^[^\s<>@,;\r\n]+@[^\s<>@,;\r\n]+\.[^\s<>@,;\r\n]+$/.test(texto);
function mensagemDe(
  pedido: PedidoExterno,
  dominio: string,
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
    // À esquerda, o resumo dos identificadores da operação: nada da pessoa.
    messageId: `<mc-${pedido.chave}@${dominio}>`,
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
  /** O primeiro app que sabe dizer que este envio é de verdade. */
  appMinimo?: string | undefined;
  /** O endereço da conta que envia. */
  enderecoDaConta?(titular: string, conexao: string): Promise<string | null>;
}): Conector {
  const dominioDoPedido = async ({ titular, conta }: PedidoExterno) =>
    dominioDe((await portas.enderecoDaConta?.(titular, conta).catch(() => null)) ?? null);
  return {
    provedor: "gmail_envio",
    ...(portas.appMinimo && { appMinimo: portas.appMinimo }),
    // O Gmail não promete um prazo após o qual a ausência prove que não haverá entrega.
    gravaAteMs: null,
    async executar(pedido, sinal) {
      const dominio = await dominioDoPedido(pedido);
      let mensagem: ReturnType<typeof mensagemDe>;
      try {
        mensagem = mensagemDe(pedido, dominio);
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
        if (!anexos) throw new Error("Sem quem leia os anexos.");
        if (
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
          throw new AnexoNaoConferivel();
        sinal.throwIfAborted();
      } catch (erro) {
        return erro instanceof AnexoNaoConferivel
          ? { situacao: "nao_enviado", motivo: "anexo_indisponivel" }
          : DEVOLVIDA;
      }
      if (!anexos) return DEVOLVIDA;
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
        return DEVOLVIDA;
      }
      if (!chamou) return { situacao: "sem_permissao" };
      if (resposta.valor === "credencial_recusada") return DEVOLVIDA;
      if (resposta.valor === "limite_de_uso")
        return { situacao: "limite_de_uso", esperarSegundos: 60 };
      if (resposta.valor === "recusada")
        return { situacao: "nao_enviado", motivo: "mensagem_invalida" };
      return resposta.valor === "feito" ? { situacao: "feito" } : { situacao: "sem_permissao" };
    },
    async conferir(pedido, sinal) {
      const mensagem = mensagemDe(pedido, await dominioDoPedido(pedido));
      const chamadoEm = Date.parse(pedido.chamadoEm ?? "");
      // Sem o registro de quando saiu, só o identificador prova.
      const igual = Number.isFinite(chamadoEm) ? { ...mensagem, chamadoEm } : undefined;
      let encontrada = false;
      try {
        const chamou = await portas.comAcesso(
          pedido.titular,
          pedido.conta,
          PERMISSAO_DE_LEITURA_GMAIL,
          async (acesso) => {
            encontrada = await portas.transporte.procurarEnviada(
              acesso,
              mensagem.messageId,
              sinal,
              igual,
            );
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
