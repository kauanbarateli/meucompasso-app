import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import type { Relogio } from "@app/base/relogio";
import type { Banco } from "@app/servidor/banco";
import type { Contexto, LeitorDeConta } from "@app/servidor/modulo";
import type { Segredos } from "@app/servidor/segredos";
import type { Provedor, Registrar } from "./provedor.ts";

export interface FontesDasConexoes {
  banco: Pick<Banco, "comoPessoa">;
  conta: LeitorDeConta;
  aceitesExigidos?: Readonly<Record<string, number>>;
  /** Um por serviço. O que é de cada um entra por aqui. */
  provedores: readonly Provedor[];
  segredos: Segredos;
  /** Do ambiente, estável: com ela se resume a identidade que não se guarda. */
  chaveDosResumos: string;
  relogio: Relogio;
  ids: GeradorDeIds;
  retorno: (servico: string) => string;
  prazoDaChamadaMs?: number;
  registrar: Registrar;
  /** O interruptor de operação, antes de qualquer chamada ao serviço. */
  exigirConector?: (servico: string) => Promise<void>;
  /** A montagem pergunta à Agenda se a origem ainda é visível. */
  podeMostrarFoto?: (contexto: Contexto, conexao: Id) => Promise<boolean>;
  /** Chamada na transação que publica uma leitura de eventos com mudança. */
  aoMudarEventos?: (contexto: Contexto) => Promise<void>;
  /** Outra finalidade autorizada pela pessoa pode exigir a sincronização de calendário oculto. */
  precisaDeEventos?: (contexto: Contexto, calendario: string) => Promise<boolean>;
}

export type CadastroDoModulo = Pick<
  FontesDasConexoes,
  | "provedores"
  | "segredos"
  | "chaveDosResumos"
  | "ids"
  | "registrar"
  | "prazoDaChamadaMs"
  | "exigirConector"
  | "aoMudarEventos"
  | "precisaDeEventos"
  | "podeMostrarFoto"
>;

export interface FontesDoModulo extends Omit<CadastroDoModulo, "provedores" | "prazoDaChamadaMs"> {
  provedores: ReadonlyMap<string, Provedor>;
  prazoMs: number;
}

export type Fontes = Omit<FontesDasConexoes, keyof CadastroDoModulo> & FontesDoModulo;
