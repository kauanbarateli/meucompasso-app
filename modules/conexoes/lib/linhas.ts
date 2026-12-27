/** As tabelas do módulo e a tradução delas para o domínio. */
import type { Id } from "@app/base/identificadores";
import { type Instante, instante } from "@app/base/tempo";
import type { Canal, Transacao } from "@app/servidor/modulo";
import { sql } from "kysely";
import type { Conexao, Motivo, Situacao } from "../dominio.ts";

/** Uma transação já no papel da pessoa. */
export interface NaConta {
  banco: Transacao;
  titular: Id;
  agora: Instante;
}

const SITUACOES: Record<string, Situacao> = {
  active: "ativa",
  needs_reconnect: "precisa_reconectar",
  disconnected: "desconectada",
};
const NO_BANCO: Record<Situacao, string> = {
  ativa: "active",
  precisa_reconectar: "needs_reconnect",
  desconectada: "disconnected",
};
const MOTIVOS: Record<string, Motivo> = {
  expired: "expirada",
  refused: "recusada",
  revoked: "revogada",
};
const MOTIVO_NO_BANCO: Record<Motivo, string> = {
  expirada: "expired",
  recusada: "refused",
  revogada: "revoked",
};

export interface LinhaDeConexao extends Conexao {
  id: Id;
  versao: number;
  servico: string;
  identidade: string;
  rotulo: string;
  conectadaEm: Instante;
  copiaApagadaEm: Instante | null;
  exclusaoDesde: Instante | null;
  tentativas: number;
  alteradaEm: Instante;
  canal: Canal;
}

const momento = (valor: Date | null) => (valor ? instante(valor.toISOString()) : null);

/** A linha como o banco a devolve. */
interface Gravada {
  id: Id;
  version: number;
  generation: number;
  service: string;
  external_id: string;
  label: string;
  status: string;
  reason: string | null;
  needs_since: Date | null;
  connected_at: Date;
  content_deleted_at: Date | null;
  deletion_started_at: Date | null;
  retry_count: number;
  updated_at: Date | null;
  failed_at: Date | null;
  changed_at: Date;
  changed_channel: Canal;
}

function daTabela(linha: Gravada): LinhaDeConexao {
  return {
    id: linha.id,
    versao: linha.version,
    geracao: linha.generation,
    servico: linha.service,
    identidade: linha.external_id,
    rotulo: linha.label,
    situacao: SITUACOES[linha.status] as Situacao,
    motivo: linha.reason ? (MOTIVOS[linha.reason] as Motivo) : null,
    precisaDesde: momento(linha.needs_since),
    atualizadaEm: momento(linha.updated_at),
    falhouEm: momento(linha.failed_at),
    conectadaEm: momento(linha.connected_at) as Instante,
    copiaApagadaEm: momento(linha.content_deleted_at),
    exclusaoDesde: momento(linha.deletion_started_at),
    tentativas: linha.retry_count,
    alteradaEm: momento(linha.changed_at) as Instante,
    canal: linha.changed_channel,
  };
}

/**
 * Autorizar, concluir e desconectar de uma pessoa acontecem um por vez. Sem isto, os pedidos e
 * as contas seriam travados em ordens diferentes. Quem na mesma transação anota no diário trava
 * o contador antes (`travarDiario`), como o comando faz.
 */
export async function travarContas({ banco, titular }: NaConta): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(hashtext('connections'), hashtext(${titular}))`.execute(
    banco,
  );
}

export async function lerConexao(
  { banco, titular }: Pick<NaConta, "banco" | "titular">,
  id: Id,
  trava: "nenhuma" | "escrita" = "nenhuma",
): Promise<LinhaDeConexao | null> {
  let consulta = banco
    .selectFrom("connections")
    .selectAll()
    .where("owner_id", "=", titular)
    .where("id", "=", id);
  if (trava === "escrita") consulta = consulta.forUpdate();
  const linha = await consulta.executeTakeFirst();
  return linha ? daTabela(linha as Gravada) : null;
}

export async function listarConexoes({ banco, titular }: NaConta): Promise<LinhaDeConexao[]> {
  const linhas = await banco
    .selectFrom("connections")
    .selectAll()
    .where("owner_id", "=", titular)
    .orderBy("connected_at")
    .orderBy("id")
    .execute();
  return linhas.map((linha) => daTabela(linha as Gravada));
}

/** Grava a situação que o domínio decidiu. A versão sobe junto. */
export async function gravarConexao(
  { banco, titular, agora }: NaConta,
  id: Id,
  conexao: Conexao,
  canal: Canal,
  extras: Record<string, unknown> = {},
): Promise<void> {
  await banco
    .updateTable("connections")
    .set({
      status: NO_BANCO[conexao.situacao],
      reason: conexao.motivo && MOTIVO_NO_BANCO[conexao.motivo],
      generation: conexao.geracao,
      needs_since: conexao.precisaDesde,
      updated_at: conexao.atualizadaEm,
      failed_at: conexao.falhouEm,
      version: sql`version + 1`,
      changed_at: agora,
      changed_channel: canal,
      ...extras,
    })
    .where("owner_id", "=", titular)
    .where("id", "=", id)
    .execute();
}

export async function permissoesDe({ banco, titular }: NaConta, conexao: Id): Promise<string[]> {
  const linhas = await banco
    .selectFrom("connection_permissions")
    .select("permission")
    .where("owner_id", "=", titular)
    .where("connection_id", "=", conexao)
    .where("disabled_at", "is", null)
    .where("granted", "=", true)
    .execute();
  return linhas.map((linha) => linha.permission as string);
}
