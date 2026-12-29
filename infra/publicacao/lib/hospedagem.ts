/**
 * A porta da hospedagem: o que publicar e voltar precisam dela, e nada mais. Há dois
 * adaptadores: `hospedagem-local.ts` e `hospedagem-vercel.ts`.
 */
export interface Publicacao {
  versao: string;
  /** Qual implantação dela: o mesmo código instalado de novo é outra, com as suas variáveis. */
  implantacao: string;
}

export interface Pacote {
  versao: string;
  /** Cópia compilada do repositório nessa versão. */
  pasta: string;
}

/** A versão já instalada, ainda sem atender ninguém. */
export interface Candidata {
  /** Onde conferir a saúde antes de pôr no ar, e o que mandar junto. */
  endereco: string;
  cabecalhos: Record<string, string>;
  promover(): Promise<void>;
  /** Não vai ao ar: a hospedagem libera o que puder. Depois de promovida, não faz nada. */
  descartar(): void;
}

/** Não dá para saber o que está no ar. Nada avança: não é o mesmo que não haver nada. */
export class NoArDesconhecido extends Error {
  constructor(motivo: string) {
    super(`Não dá para saber o que está no ar: ${motivo}`);
    this.name = "NoArDesconhecido";
  }
}

/** Recusa dada antes de pedir qualquer coisa ao fornecedor: nada pode ter mudado. */
export class NadaPedido extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = "NadaPedido";
  }
}

/** O último pedido de troca, como a hospedagem o mostra. */
export interface Troca {
  emAndamento: boolean;
  /** Acabou sem trocar. */
  falhou: boolean;
  /** O que distingue este pedido dos outros. */
  marca: string;
  tipo: "promover" | "voltar";
  /** A versão a que ele leva, ou `null` se não se sabe. */
  destino: string | null;
  /** A de que ele saiu, ou `null` se não se sabe. */
  origem: string | null;
}

export interface Hospedagem {
  /** Não há efeito que sobre: a troca é deste processo, e ou está pela metade ou acabou. */
  readonly semEfeitoAtrasado?: boolean;
  /**
   * Põe no ar o que está registrado, se uma troca ficou pela metade. Diz o que fez, ou `null`.
   */
  consertar(variaveis: Record<string, string>): Promise<string | null>;
  /**
   * Os nomes das variáveis de produção que a hospedagem já guarda, para conferir antes de
   * publicar. Só os nomes. Sem a lista inteira, lança.
   */
  nomesDasVariaveis(): Promise<string[]>;
  /** A que atende agora, `null` se nada atende. Sem saber, lança `NoArDesconhecido`. */
  atual(): Promise<Publicacao | null>;
  /** A implantação desta versão que tem aprovação gravada, ou `null`. */
  aprovacao(versao: string): Promise<string | null>;
  /** Uma nova publicação desta versão começa sem a aprovação de antes. */
  revogarConferencia(versao: string): Promise<void>;
  /** Instala com essas variáveis, sem pôr no ar. */
  publicar(pacote: Pacote, variaveis: Record<string, string>): Promise<Candidata>;
  /** Grava a aprovação do que o domínio atende. Só `aprovar.ts` chama. */
  marcarConferida(publicacao: Publicacao): Promise<void>;
  /** Volta à imediatamente anterior, e só a ela, como no plano gratuito da Vercel. */
  voltar(variaveis: Record<string, string>): Promise<Publicacao>;
  /** A versão que `voltar` poria no ar, ou `null` se não há. Só consta a que atendia aprovada. */
  anterior(): Promise<string | null>;
  /** Tira do domínio o que estiver nele: a primeira publicação que não se provou. */
  retirar(): Promise<void>;
  /** Se algo responde no endereço do ambiente. Sem poder dizer que não, responde que sim. */
  responde(): Promise<boolean>;
  /** `null` se o fornecedor não tem registro de troca nenhuma. */
  ultimaTroca(): Promise<Troca | null>;
}

/** Se é esta implantação, e não outra da mesma versão, a que está aprovada. */
export const atendeAprovada = async (
  hospedagem: Hospedagem,
  { versao, implantacao }: Publicacao,
): Promise<boolean> => (await hospedagem.aprovacao(versao)) === implantacao;
