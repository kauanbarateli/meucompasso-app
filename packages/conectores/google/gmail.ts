/** O acesso restrito ao Gmail só pode ser habilitado após aprovação própria. */
export const ESCOPO_DE_LEITURA_GMAIL = "https://www.googleapis.com/auth/gmail.readonly";

export interface FiltroDoGmail {
  texto: string;
  remetente: string;
  depois: string | null;
  antes: string | null;
  comAnexo: boolean;
  /** `depois` e `antes` no fuso da pessoa, em segundos desde 1970: o começo e o fim do intervalo. */
  limites?: { desde: number | null; ate: number | null };
}
/** A pesquisa mostra uma página só, das mensagens mais recentes. */
export const LIMITE_DA_PESQUISA_GMAIL = 25;
/** A origem recusou de um jeito que a pessoa pode resolver. */
export class RecusaDoGmail extends Error {
  readonly motivo: "sem_permissao" | "reconectar" | "api_desativada";
  constructor(motivo: "sem_permissao" | "reconectar" | "api_desativada") {
    super("O Gmail recusou o pedido.");
    this.motivo = motivo;
  }
}
export interface AnexoDoGmail {
  id: string;
  nome: string;
  tipo: string;
  tamanho: number;
  linkDoDrive: string | null;
}
export interface MetadadosDeRespostaGmail {
  conversa: string;
  messageId: string;
  referencias: readonly string[];
  replyTo: readonly string[];
  from: string;
  to: readonly string[];
  cc: readonly string[];
}
export interface MensagemDoGmail {
  id: string;
  assunto: string;
  remetente: string;
  data: string;
  texto: string;
  html: string | null;
  anexos: readonly AnexoDoGmail[];
  resposta?: MetadadosDeRespostaGmail;
}
export interface TransporteDoGmail {
  procurar(
    acesso: string,
    filtro: FiltroDoGmail,
    sinal: AbortSignal,
  ): Promise<readonly Omit<MensagemDoGmail, "texto" | "html" | "resposta">[]>;
  abrir(acesso: string, id: string, sinal: AbortSignal): Promise<MensagemDoGmail | null>;
}

/** Sem rede própria: quem monta escolhe o transporte, simulado ou o de `gmail-api.ts`. */
export function conectorDoGmail(transportar: TransporteDoGmail) {
  return {
    procurar: (acesso: string, filtro: FiltroDoGmail, sinal: AbortSignal) =>
      transportar.procurar(acesso, filtro, sinal),
    abrir: (acesso: string, id: string, sinal: AbortSignal) => transportar.abrir(acesso, id, sinal),
  };
}
