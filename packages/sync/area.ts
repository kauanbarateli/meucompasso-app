/**
 * O que uma área declara para gravar no aparelho. Quem executa (`packages/cliente/local.ts`) só
 * conhece estes tipos; a área fica com a regra e não vê transação, recibo nem ponte.
 *
 * A área lê e grava registros da cópia. O registro principal de uma entidade tem o tipo dela, e
 * excluir marca o registro em vez de apagá-lo: o identificador continua usado. O tipo `recibo` é
 * de quem executa. Nada do que foi lido se altera no lugar: grava-se um registro novo.
 */
import type { Fuso, Instante } from "@app/base/tempo";
import type { RegistroLocal } from "./motor.ts";
import type { Alteracoes, Valor } from "./protocolo.ts";

/** A hora e o fuso de um pedido, os mesmos do começo ao fim dele. */
export interface Momento {
  agora: Instante;
  fuso: Fuso;
}

export type CamposDaArea = Record<string, unknown>;

export interface LeituraDaArea {
  /** O registro lido pode ser o próprio salvo: não mude o que leu, grave um novo. */
  registro(tipo: string, id: string): RegistroLocal | undefined;
  /** Percorre a cópia: leia uma vez por pedido, e não uma vez por linha. */
  registros(tipo: string): RegistroLocal[];
}

export interface EscritaDaArea extends LeituraDaArea {
  gravar(registro: RegistroLocal): void;
  apagar(tipo: string, id: string): void;
}

/** O formato que um esquema do contrato da área já cumpre. */
export interface Validador<T> {
  safeParse(valor: unknown): { success: true; data: T } | { success: false };
}

export interface ConsultaLocal<Entrada = unknown, Linhas = unknown> {
  entrada: Validador<Entrada>;
  /** Dentro da transação e sem esperar nada; o que volta daqui é copiado. */
  carregar(leitura: LeituraDaArea, entrada: Entrada, momento: Momento): Linhas;
  /** Fora da transação. Nulo ou indefinido quer dizer que o registro não existe. */
  montar(linhas: Linhas, entrada: Entrada, momento: Momento): unknown;
}

export interface RegistroDaArea {
  versao: number;
  campos: CamposDaArea;
  alteradoEm: Instante;
  canal: string;
}

export interface AlteracaoDaArea {
  versao: number;
  campos: CamposDaArea;
  agora: Instante;
  /** O do pedido: é com a hora dele que se sabe que dia é para quem grava. */
  fuso: Fuso;
  canal: string;
}

export interface EntidadeLocal {
  /** O tipo do registro principal: é por ele que se sabe se o identificador já foi usado. */
  tipo: string;
  ler(leitura: LeituraDaArea, id: string, momento: Momento): RegistroDaArea | null;
  inserir(escrita: EscritaDaArea, id: string, alteracao: AlteracaoDaArea): void;
  atualizar(escrita: EscritaDaArea, id: string, alteracao: AlteracaoDaArea): void;
  remover(escrita: EscritaDaArea, id: string, alteracao: AlteracaoDaArea): void;
}

export type Impedimento = { code: string; message: string } | { conflito: string };

/** Um comando de outra área, no formato que a tela mandaria. */
export interface ComandoJunto {
  command: string;
  entity_id: string;
  observed_version: number | null;
  changes: Alteracoes;
}

/** As mesmas opções do comando do serviço, sem o que só existe com conta. */
export interface ComandoLocal {
  /** `esvaziar` não tem versão nem campos: vale para o que a área já tiver excluído. */
  operacao: "criar" | "editar" | "excluir" | "esvaziar";
  entidade: EntidadeLocal;
  /** Campos cujo valor atual não vai para o recibo de conflito, como no serviço. */
  sigilosos?: readonly string[];
  /**
   * Só em `esvaziar`: apaga de verdade o que já estava excluído no pedido, e nada mais. Apaga um
   * lote por transação, porque a ponte recusa mensagem grande, e devolve se ainda resta.
   */
  esvaziar?(escrita: EscritaDaArea, momento: Momento): boolean;
  /**
   * Comandos de outras áreas que entram na mesma transação: ou grava tudo, ou nada. Cada um passa
   * pelas regras da área dele e decide sobre o que havia antes deste; se um não se aplicar, o
   * recibo leva o motivo dele. Cada registro aparece uma vez só.
   */
  junto?(
    leitura: LeituraDaArea,
    id: string,
    campos: CamposDaArea,
    momento: Momento,
  ): readonly ComandoJunto[];
  campos?: Validador<CamposDaArea>;
  regra?(campos: CamposDaArea): string | null;
  /** Só vale sobre a versão que a pessoa via. */
  versaoExata?: boolean;
  /** Nunca junta com mudança que a pessoa não viu. */
  semJuncao?: boolean;
  jaCumprido?(atual: RegistroDaArea, campos: CamposDaArea): boolean;
  exigeVersaoVista?(campos: CamposDaArea): boolean;
  impedimento?(
    leitura: LeituraDaArea,
    id: string,
    campos: CamposDaArea,
    momento: Momento,
  ): Impedimento | null;
  conflitosAdicionais?(
    atual: RegistroDaArea,
    campos: CamposDaArea,
  ): readonly { field: string; current?: Valor }[];
}

/** O que uma área entrega. Os nomes são os mesmos que a tela já pede ao serviço. */
export interface AreaLocal {
  consultas: Readonly<Record<string, ConsultaLocal>>;
  comandos: Readonly<Record<string, ComandoLocal>>;
}

/*
 * Área de fora: o dado mora fora da cópia (arquivos numa pasta) e o pedido espera entre uma
 * transação e outra. A cópia guarda só o que a área quiser lembrar. O envelope, a repetição e o
 * recibo continuam com quem executa.
 */

export interface AcessoDaArea {
  /** Uma gravação da cópia. O que `trabalho` grava vai junto, e nada fica pela metade. */
  transacao<T>(trabalho: (escrita: EscritaDaArea) => T): Promise<T>;
}

/** Recusa da área de fora. Quem executa a entrega à tela como falha de dados. */
export class FalhaDaArea extends Error {
  readonly codigo: string;

  constructor(codigo: string, mensagem: string) {
    super(mensagem);
    this.name = "FalhaDaArea";
    this.codigo = codigo;
  }
}

export interface PedidoDeFora {
  entity_id: string;
  observed_version: number | null;
  changes: Alteracoes;
}

export interface DecisaoDeFora {
  result: "applied" | "conflict" | "rejected";
  code: string | null;
  message: string | null;
  version: number | null;
  /** Alguma coisa foi gravada: o recibo leva o número da mudança. */
  mudou?: boolean;
}

export interface ConsultaDeFora<Entrada = unknown> {
  entrada: Validador<Entrada>;
  /** Nulo ou indefinido quer dizer que o registro não existe. */
  responder(acesso: AcessoDaArea, entrada: Entrada, momento: Momento): Promise<unknown>;
}

export interface ComandoDeFora {
  /** O tipo do registro principal, para a operação seguinte se encadear nesta. */
  tipo: string;
  /**
   * Repetir o mesmo pedido, depois de uma queda sem recibo, não pode fazer duas vezes: quem
   * executa só reconhece o que chegou a ter recibo.
   */
  executar(acesso: AcessoDaArea, pedido: PedidoDeFora, momento: Momento): Promise<DecisaoDeFora>;
}

export interface AreaDeFora {
  consultas: Readonly<Record<string, ConsultaDeFora>>;
  comandos: Readonly<Record<string, ComandoDeFora>>;
}
