/**
 * O que saiu do serviço e não pode voltar numa restauração, anotado fora do banco. O formato é o
 * que a recuperação reaplica (`infra/recuperacao`): só identificadores, nunca conteúdo.
 */
export interface ContaExcluida {
  kind: "account";
  owner_id: string;
}

/** A reunião retirada e o documento que ela tinha, ou o identificador nulo se nada chegou. */
export interface ReuniaoRetirada {
  kind: "meeting";
  owner_id: string;
  session_id: string;
  document_id: string;
}

/** A conversa apagada e as propostas ligadas a ela. Sem texto ou conteúdo. */
export interface ConversaApagada {
  kind: "conversation";
  owner_id: string;
  conversation_id: string;
}

export type Exclusao = ContaExcluida | ReuniaoRetirada | ConversaApagada;

export interface RegistroDeExclusoes {
  /** Só volta depois de a anotação estar guardada. Anotar de novo não faz mal. */
  registrar(exclusao: Exclusao, quando: string): Promise<void>;
}
