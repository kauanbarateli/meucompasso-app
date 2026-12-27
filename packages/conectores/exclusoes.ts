/**
 * O que saiu do serviço e não pode voltar numa restauração, anotado fora do banco. O formato é o
 * que a recuperação reaplica (`infra/recuperacao`): só identificadores, nunca conteúdo.
 */
export interface ContaExcluida {
  kind: "account";
  owner_id: string;
}

export interface RegistroDeExclusoes {
  /** Só volta depois de a anotação estar guardada. Anotar de novo não faz mal. */
  registrar(exclusao: ContaExcluida, quando: string): Promise<void>;
}
