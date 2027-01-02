/**
 * O que a área de Finanças no app sem conta guarda, e como se lê e grava. Cada tabela do serviço
 * é um tipo de registro da cópia, com os mesmos nomes de campo. Quem não tem nenhum deles (a cópia
 * de antes de Finanças) lê tudo vazio.
 */

import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import { type Id, identificador } from "@app/base/identificadores";
import { type DiaCivil, diaCivilDe, type Instante, instante } from "@app/base/tempo";
import type { AlteracaoDaArea, EscritaDaArea, LeituraDaArea, Momento } from "@app/sync/area";
import type { RegistroLocal } from "@app/sync/motor";
import type {
  Categoria,
  CategoriaDeGasto,
  Movimento,
  TipoDeConta,
  TipoDeItem,
} from "../dominio.ts";
import type { IdentidadeDoOfx } from "./extrato.ts";
import type { Frequencia } from "./repeticao.ts";

export const TIPOS = {
  conta: "contaapagar",
  pagamento: "pagamento_de_conta",
  serie: "repeticao",
  lancamento: "lancamento",
  contaBancaria: "conta_bancaria",
  preferencia: "preferencia_de_valores",
  orcamento: "orcamento",
  meta: "meta_de_economia",
  aporte: "aporte",
  cartao: "cartao",
  compra: "compranocartao",
  item: "itemdafatura",
  pagamentoDaFatura: "pagamentodefatura",
  lote: "lote_extrato",
  mapa: "mapa_de_extrato",
} as const;

export interface Opcoes {
  /** Quem gera os identificadores do que nasce aqui. */
  ids: GeradorDeIds;
  /** A conta deste Mac: a preferência de valores ocultos leva o identificador dela. */
  titular: string;
}

export interface Alterado {
  changed_at: string;
  changed_channel: string;
}
export interface Criado extends Alterado {
  created_at: string;
}
export interface Excluivel {
  deleted_at: string | null;
}

export interface CamposDaContaAPagar extends Criado, Excluivel {
  name: string;
  amount_cents: number;
  due_on: DiaCivil;
  alert_time: string | null;
  direction: "pagar" | "receber";
  adjusted: boolean;
  series_id: string | null;
  series_period: string | null;
  series_mark: string | null;
  removed_by_series: boolean;
  /** Apagada de vez: sobra só o período que ela ocupava na repetição, para não renascer. */
  emptied?: true;
}
export interface CamposDoPagamento {
  bill_id: string;
  amount_cents: number;
  paid_on: DiaCivil;
  created_at: string;
  undone_at: string | null;
}
export interface CamposDaSerie extends Criado {
  name: string;
  amount_cents: number;
  direction: "pagar" | "receber";
  frequency: Frequencia;
  starts_on: DiaCivil;
  month_day: number;
  until_on: DiaCivil | null;
  alert_time: string | null;
  paused: boolean;
  skip_before: DiaCivil | null;
  successor_id: string | null;
  previous_until: DiaCivil | null;
}
export interface CamposDoLancamento extends Criado, Excluivel {
  kind: Movimento;
  amount_cents: number;
  occurred_on: DiaCivil;
  description: string;
  category: Categoria | null;
  account_id: string | null;
  destination_id: string | null;
  origin: "manual" | "conta_a_pagar";
  /** Tirado pela reversão de um extrato: não é exclusão da pessoa, e não se restaura. */
  removed_by_import?: true;
}
export interface CamposDaContaBancaria extends Criado {
  name: string;
  kind: TipoDeConta;
  initial_cents: number;
}
export interface CamposDaPreferencia extends Alterado {
  hidden: boolean;
}
export interface CamposDoOrcamento extends Criado {
  month: string;
  limits: Partial<Record<CategoriaDeGasto, number>>;
}
export interface CamposDaMeta extends Criado, Excluivel {
  name: string;
  target_cents: number;
  due_on: DiaCivil;
}
export interface CamposDoAporte extends Criado, Excluivel {
  goal_id: string;
  amount_cents: number;
  contributed_on: DiaCivil;
}
export interface CamposDoCartao extends Criado {
  name: string;
  closing_day: number;
  due_day: number;
}
export interface CamposDaCompra extends Criado, Excluivel {
  card_id: string;
  description: string;
  category: CategoriaDeGasto;
  amount_cents: number;
  installments: number;
  bought_on: DiaCivil;
}
export interface CamposDoItem extends Criado, Excluivel {
  card_id: string;
  purchase_id: string | null;
  kind: "parcela" | TipoDeItem;
  installment: number | null;
  installments: number | null;
  description: string;
  category: CategoriaDeGasto;
  amount_cents: number;
  invoice_month: string;
  closes_on: DiaCivil;
  due_on: DiaCivil;
  occurred_on: DiaCivil;
}
export interface CamposDoPagamentoDaFatura extends Criado {
  card_id: string;
  ledger_id: string;
  /** Ligado a um lançamento que já existia: desfazer não o apaga. */
  linked: boolean;
  amount_cents: number;
  paid_on: DiaCivil;
  parts: { invoice_month: string; category: CategoriaDeGasto; amount_cents: number }[];
  undone_at: string | null;
}

/** Uma linha de extrato importada. Nomes curtos: o lote inteiro vai numa gravação só. */
export interface LinhaDoLote {
  /** O número dela no arquivo. */
  n: number;
  d: DiaCivil;
  /** A descrição, que sai quando a linha é revertida. */
  t?: string;
  /** Centavos, com sinal. */
  v: number;
  /** A ocorrência entre linhas iguais. */
  o: number;
  a: "create" | "link" | "pay";
  /** O vínculo deu conta bancária ao lançamento. */
  c?: true;
  /** Lançamento, conta a pagar e pagamento ligados, cada um com a versão que o lote deixou. */
  e?: string;
  ev?: number;
  b?: string;
  bv?: number;
  p?: string;
  pv?: number;
  /** O identificador do banco no OFX. */
  f?: string;
  /** Revertida. */
  r?: true;
  /** Por que ficou depois da reversão. */
  k?: "alterado" | "fatura" | "outro_extrato";
}
export interface CamposDoLote extends Criado {
  account_id: string;
  reverted_at: string | null;
  known_rows: number;
  error_rows: number;
  ignored_rows: number;
  /** A identidade do banco do arquivo OFX. */
  ofx: IdentidadeDoOfx | null;
  rows: LinhaDoLote[];
}
/** O que a conta bancária lembra do último extrato. O registro leva o identificador dela. */
export interface CamposDoMapa {
  mapping: Record<string, unknown>;
  ofx_bank_id: string | null;
  ofx_branch_id: string | null;
  ofx_account_id: string | null;
  changed_at: string;
}

export type Linha<T> = T & { id: Id; version: number };

const linhaDe = <T>({ entity_id, version, fields }: RegistroLocal) =>
  ({ ...fields, id: entity_id, version }) as unknown as Linha<T>;

export function gravado<T>(leitura: LeituraDaArea, tipo: string, id: string): Linha<T> | undefined {
  const registro = leitura.registro(tipo, id);
  return registro && linhaDe<T>(registro);
}

export const todos = <T>(leitura: LeituraDaArea, tipo: string): Linha<T>[] =>
  leitura.registros(tipo).map((registro) => linhaDe<T>(registro));

export function gravar<T extends object>(
  escrita: EscritaDaArea,
  tipo: string,
  id: string,
  version: number,
  campos: T,
) {
  escrita.gravar({
    type: tipo,
    entity_id: id,
    version,
    fields: campos as unknown as RegistroLocal["fields"],
  });
}

/** Muda só o que veio. Sem `version`, o registro ganha a versão seguinte. */
export function mudar<T extends object>(
  escrita: EscritaDaArea,
  tipo: string,
  id: string,
  campos: Partial<T>,
  version?: number,
) {
  const atual = escrita.registro(tipo, id);
  if (!atual) return;
  gravar(escrita, tipo, id, version ?? atual.version + 1, { ...atual.fields, ...campos });
}

export const marcas = ({ agora, canal }: Pick<AlteracaoDaArea, "agora" | "canal">) => ({
  changed_at: agora,
  changed_channel: canal,
});
export const nascimento = (alteracao: Pick<AlteracaoDaArea, "agora" | "canal">) => ({
  created_at: alteracao.agora,
  ...marcas(alteracao),
});

export const hojeDe = ({ agora, fuso }: Momento): DiaCivil => diaCivilDe(agora, fuso);
export const momentoDe = (valor: string): Instante => instante(valor);
export const id = (texto: string): Id => identificador(texto);

export const porCriacao = <T extends Criado & { id: string }>(a: T, b: T) =>
  a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);

/** A preferência que vale para a área toda: com os valores ocultos, nenhum número sai. */
export function preferenciaDeValores(leitura: LeituraDaArea) {
  const [preferencia] = todos<CamposDaPreferencia>(leitura, TIPOS.preferencia);
  return {
    oculto: preferencia?.hidden ?? false,
    versaoDaPreferencia: preferencia?.version ?? 1,
  };
}
