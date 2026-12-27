/**
 * O que sai por prazo. Onde há política, o banco confere de novo e recusa o que ainda está
 * no prazo pelo relógio dele.
 */
import type { Id } from "@app/base/identificadores";
import type { Instante } from "@app/base/tempo";
import { type RawBuilder, sql } from "kysely";
import type { Transacao } from "../modulo.ts";
import { LIMITES } from "./limites.ts";

const DIA = 24 * 60 * 60_000;

/**
 * A regra de todo corte: o que é mais antigo que o instante devolvido pode sair. Vale o
 * relógio mais atrasado entre o do processo e o do banco, e um dia de folga além do prazo,
 * para um processo adiantado não encurtar prazo nenhum.
 */
export async function cortes(banco: Transacao, agora: Instante) {
  const { rows } = await sql<{ base: Date }>`
    SELECT least(${agora}::timestamptz, now()) AS base
  `.execute(banco);
  const { base } = rows[0] as { base: Date };
  return (prazoEmDias: number) =>
    new Date(base.getTime() - (prazoEmDias + LIMITES.folgaDias) * DIA).toISOString() as Instante;
}

/**
 * Recibos, diário e trabalhos encerrados, de todas as contas, no papel do executor. Só as
 * datas são citadas: o conteúdo e as outras colunas não entram.
 */
export async function apagarVencidos(banco: Transacao, agora: Instante): Promise<number> {
  const corte = await cortes(banco, agora);
  const {
    rows: [atividade],
  } = await sql<{ apagadas: number }>`
    SELECT activity_private.purge_useful_activity((${agora}::timestamptz AT TIME ZONE 'UTC')::date) AS apagadas
  `.execute(banco);
  const comandos = [
    sql`DELETE FROM private_access_passes WHERE ctid IN (SELECT ctid FROM private_access_passes WHERE expires_at < ${corte(1)} LIMIT ${LIMITES.loteDaLimpeza})`,
    sql`DELETE FROM private_access_attempts WHERE ctid IN (SELECT ctid FROM private_access_attempts WHERE updated_at < ${corte(1)} AND (blocked_until IS NULL OR blocked_until < now()) LIMIT ${LIMITES.loteDaLimpeza})`,
    sql`DELETE FROM private_access_epochs WHERE ctid IN (SELECT ctid FROM private_access_epochs WHERE updated_at < ${corte(1)} LIMIT ${LIMITES.loteDaLimpeza})`,
    sql`DELETE FROM draft_keys WHERE ctid IN (SELECT ctid FROM draft_keys WHERE expires_at < ${corte(0)} LIMIT ${LIMITES.loteDaLimpeza})`,
    sql`DELETE FROM operation_receipts WHERE ctid IN (SELECT ctid FROM operation_receipts
        WHERE recorded_at < ${corte(LIMITES.recibosDias)} LIMIT ${LIMITES.loteDaLimpeza})`,
    sql`DELETE FROM change_log WHERE ctid IN (SELECT ctid FROM change_log WHERE changed_at < ${corte(LIMITES.diarioDias)} LIMIT ${LIMITES.loteDaLimpeza})`,
    sql`DELETE FROM jobs WHERE ctid IN (SELECT ctid FROM jobs
        WHERE (status IN ('done', 'canceled')
               AND finished_at < ${corte(LIMITES.concluidosDias)})
           OR (status = 'failed' AND finished_at < ${corte(LIMITES.comFalhaDias)})
        LIMIT ${LIMITES.loteDaLimpeza})`,
  ];
  let apagadas = atividade?.apagadas ?? 0;
  for (const comando of comandos) {
    apagadas += Number((await comando.execute(banco)).numAffectedRows ?? 0);
  }
  return apagadas;
}

const DE_AUTORIZACAO: ReadonlyArray<{
  tabela: string;
  lote: (corte: Instante, linhas: number) => RawBuilder<unknown>;
}> = [
  {
    tabela: "identity.oauthAccessToken",
    lote: (corte, linhas) => sql`
      DELETE FROM identity."oauthAccessToken" WHERE id IN (
        SELECT id FROM identity."oauthAccessToken" WHERE "expiresAt" < ${corte} LIMIT ${linhas})`,
  },
  {
    // Pelo prazo, e nunca por `revoked`: o já trocado é o que denuncia o reuso.
    tabela: "identity.oauthRefreshToken",
    lote: (corte, linhas) => sql`
      DELETE FROM identity."oauthRefreshToken" WHERE id IN (
        SELECT id FROM identity."oauthRefreshToken" WHERE "expiresAt" < ${corte} LIMIT ${linhas})`,
  },
  {
    tabela: "identity.deleted_account_tokens",
    lote: (corte, linhas) => sql`
      DELETE FROM identity.deleted_account_tokens WHERE token_hash IN (
        SELECT token_hash FROM identity.deleted_account_tokens
        WHERE expires_at < ${corte} LIMIT ${linhas})`,
  },
  {
    tabela: "identity.answered_consent",
    lote: (corte, linhas) => sql`
      DELETE FROM identity.answered_consent WHERE request_hash IN (
        SELECT request_hash FROM identity.answered_consent
        WHERE expires_at < ${corte} LIMIT ${linhas})`,
  },
  {
    tabela: "identity.registration_daily_slot",
    lote: (corte, linhas) => sql`
      DELETE FROM identity.registration_daily_slot WHERE id IN (
        SELECT id FROM identity.registration_daily_slot
        WHERE coalesce(completed_at, reserved_at) < ${corte}::timestamptz - interval '30 seconds' LIMIT ${linhas})`,
  },
  {
    tabela: "identity.password_attempt",
    lote: (corte, linhas) => sql`
      DELETE FROM identity.password_attempt WHERE id IN (
        SELECT id FROM identity.password_attempt WHERE created_at < ${corte}::timestamptz + interval '1 day' - interval '15 minutes' LIMIT ${linhas})`,
  },
  {
    tabela: "identity.password_denial",
    lote: (corte, linhas) => sql`
      DELETE FROM identity.password_denial WHERE subject_hash IN (
        SELECT subject_hash FROM identity.password_denial WHERE expires_at < ${corte}::timestamptz + interval '1 day' LIMIT ${linhas})`,
  },
  {
    tabela: "identity.used_challenge",
    lote: (corte, linhas) => sql`
      DELETE FROM identity.used_challenge WHERE proof_hash IN (
        SELECT proof_hash FROM identity.used_challenge WHERE expires_at < ${corte}::timestamptz + interval '1 day' LIMIT ${linhas})`,
  },
  {
    tabela: "identity.recovery_rate_limit",
    lote: (corte, linhas) => sql`
      DELETE FROM identity.recovery_rate_limit WHERE subject_hash IN (
        SELECT subject_hash FROM identity.recovery_rate_limit WHERE expires_at < ${corte} LIMIT ${linhas})`,
  },
  {
    tabela: "identity.email_confirmation",
    lote: (corte, linhas) => sql`
      DELETE FROM identity.email_confirmation WHERE token_hash IN (
        SELECT token_hash FROM identity.email_confirmation WHERE expires_at < ${corte} LIMIT ${linhas})`,
  },
  {
    tabela: "identity.email_delivery_rate",
    lote: (corte, linhas) => sql`
      DELETE FROM identity.email_delivery_rate WHERE id IN (
        SELECT id FROM identity.email_delivery_rate WHERE created_at < ${corte}::timestamptz - interval '1 hour' LIMIT ${linhas})`,
  },
  {
    tabela: "identity.unconfirmed_recovery",
    lote: (corte, linhas) => sql`
      DELETE FROM identity.unconfirmed_recovery WHERE token_hash IN (
        SELECT token_hash FROM identity.unconfirmed_recovery WHERE expires_at < ${corte} LIMIT ${linhas})`,
  },
  {
    tabela: "identity.password_recovery",
    lote: (corte, linhas) => sql`
      DELETE FROM identity.password_recovery WHERE token_hash IN (
        SELECT token_hash FROM identity.password_recovery WHERE email_queue_id IS NULL AND expires_at < ${corte} LIMIT ${linhas})`,
  },
  {
    tabela: "identity.session",
    lote: (corte, linhas) => sql`
      DELETE FROM identity."session" WHERE id IN (
        SELECT id FROM identity."session" WHERE "expiresAt" < ${corte} LIMIT ${linhas})`,
  },
  {
    tabela: "identity.verification",
    lote: (corte, linhas) => sql`
      DELETE FROM identity.verification WHERE id IN (
        SELECT id FROM identity.verification WHERE "expiresAt" < ${corte} LIMIT ${linhas})`,
  },
  {
    tabela: "identity.authorization_code_grant",
    lote: (corte, linhas) => sql`
      DELETE FROM identity.authorization_code_grant WHERE code_hash IN (
        SELECT g.code_hash FROM identity.authorization_code_grant g
        WHERE g.created_at < ${corte}
          AND NOT EXISTS (SELECT 1 FROM identity."oauthAccessToken" t
                          WHERE t."authorizationCodeId" = g.code_hash)
          AND NOT EXISTS (SELECT 1 FROM identity."oauthRefreshToken" t
                          WHERE t."authorizationCodeId" = g.code_hash)
        LIMIT ${linhas})`,
  },
  {
    tabela: "identity.email_outbox",
    lote: (corte, linhas) => sql`
      DELETE FROM identity.email_outbox WHERE id IN (
        SELECT id FROM identity.email_outbox WHERE expires_at < ${corte} LIMIT ${linhas})`,
  },
  {
    tabela: "identity.email_sent",
    lote: (corte, linhas) => sql`
      DELETE FROM identity.email_sent WHERE id IN (
        SELECT id FROM identity.email_sent WHERE sent_at < ${corte} LIMIT ${linhas})`,
  },
  {
    tabela: "identity.email_suppression",
    lote: (corte, linhas) => sql`
      DELETE FROM identity.email_suppression WHERE address_hash IN (
        SELECT address_hash FROM identity.email_suppression
        WHERE expires_at < ${corte} LIMIT ${linhas})`,
  },
];

/**
 * O acesso que não virou conta. Dois comandos na mesma transação: o primeiro trava, pulando o
 * que alguém está usando para criar a conta, e o segundo confere de novo, com o banco já como
 * está depois da trava.
 */
async function apagarAcessosSemConta(banco: Transacao, corte: Instante, linhas: number) {
  const semConta = sql`NOT EXISTS (SELECT 1 FROM accounts a WHERE a.owner_id = u.id)`;
  const { rows } = await sql<{ id: string }>`
    SELECT u.id FROM identity."user" u WHERE u."createdAt" < ${corte} AND ${semConta}
    LIMIT ${linhas} FOR UPDATE SKIP LOCKED`.execute(banco);
  if (!rows.length) return 0;
  const { numAffectedRows } = await sql`
    DELETE FROM identity."user" u
    WHERE u.id = ANY(${rows.map((linha) => linha.id)}::uuid[]) AND ${semConta}`.execute(banco);
  return Number(numAffectedRows ?? 0);
}

async function apagarCopiasVencidas(banco: Transacao) {
  const { rows } = await sql<{ total: string }>`
    SELECT identity.discard_rotation_copies() AS total`.execute(banco);
  return Number(rows[0]?.total ?? 0);
}

/**
 * Um lote de cada tabela da identidade, na ordem em que saem: o vínculo depois dos tokens, e o
 * acesso sem conta por último. Vale um dia depois do prazo, como no resto.
 */
export const DA_IDENTIDADE: ReadonlyArray<{
  tabela: string;
  apagar: (banco: Transacao, corte: Instante, linhas: number) => Promise<number>;
}> = [
  ...DE_AUTORIZACAO.map(({ tabela, lote }) => ({
    tabela,
    apagar: async (banco: Transacao, corte: Instante, linhas: number) =>
      Number((await lote(corte, linhas).execute(banco)).numAffectedRows ?? 0),
  })),
  {
    tabela: "identity.registration_rate_limit",
    apagar: async (banco, corte, linhas) =>
      Number(
        (
          await sql`
        DELETE FROM identity.registration_rate_limit WHERE (scope, subject_hash, window_end) IN (
          SELECT scope, subject_hash, window_end FROM identity.registration_rate_limit
           WHERE window_end <= ${corte}::timestamptz + interval '1 day' LIMIT ${linhas})
      `.execute(banco)
        ).numAffectedRows ?? 0,
      ),
  },
  {
    tabela: "identity.recovery_network_rate_limit",
    apagar: async (banco, corte, linhas) =>
      Number(
        (
          await sql`
        DELETE FROM identity.recovery_network_rate_limit WHERE (scope, subject_hash, window_end) IN (
          SELECT scope, subject_hash, window_end FROM identity.recovery_network_rate_limit
           WHERE window_end <= ${corte}::timestamptz + interval '1 day' LIMIT ${linhas})
      `.execute(banco)
        ).numAffectedRows ?? 0,
      ),
  },
  {
    tabela: "identity.daily_network_key",
    apagar: async (banco) => {
      const { rows } = await sql<{ total: string }>`
        SELECT identity.discard_expired_network_keys() AS total`.execute(banco);
      return Number(rows[0]?.total ?? 0);
    },
  },
  {
    tabela: "identity.separated_access.vencidas",
    apagar: async (banco, corte, linhas) => {
      const { rows } = await sql<{
        total: string;
      }>`SELECT identity.mark_expired_separated(${corte}::timestamptz + interval '1 day', ${linhas}) AS total`.execute(
        banco,
      );
      return Number(rows[0]?.total ?? 0);
    },
  },
  { tabela: "identity.user", apagar: apagarAcessosSemConta },
  // Não apaga linha: esvazia a resposta guardada para repetir uma renovação, vencida a janela.
  { tabela: "identity.oauthRefreshToken.copia", apagar: apagarCopiasVencidas },
];

export async function titulares(banco: Transacao): Promise<Id[]> {
  const { rows } = await sql<{ titular: Id }>`
    SELECT owner_id AS titular FROM accounts ORDER BY owner_id
  `.execute(banco);
  return rows.map((linha) => linha.titular);
}

export interface Falha {
  /** Aponta esta falha e nenhuma outra, sem dizer de quem é. */
  numero: string;
  modulo: string;
  tipo: string;
  tentativas: number;
  erro_tipo: string | null;
  erro_codigo: string | null;
  falhou_em: Date;
}

export async function listarFalhas(banco: Transacao): Promise<Falha[]> {
  const { rows } = await sql<Falha>`
    SELECT seq AS numero, kind AS modulo, entity_type AS tipo, attempts AS tentativas,
           error_type AS erro_tipo, error_code AS erro_codigo, finished_at AS falhou_em
    FROM jobs WHERE status = 'failed' ORDER BY finished_at, seq
  `.execute(banco);
  return rows;
}

/** Volta à fila com as tentativas zeradas. Falso: não há falha definitiva com esse número. */
export async function reabrirFalha(banco: Transacao, numero: string): Promise<boolean> {
  const { numAffectedRows } = await sql`
    UPDATE jobs SET status = 'pending', attempts = 0, version = version + 1,
      run_at = NULL, finished_at = NULL, error_type = NULL, error_code = NULL,
      duration_ms = NULL
    WHERE seq = ${numero} AND status = 'failed'
  `.execute(banco);
  return numAffectedRows === 1n;
}
