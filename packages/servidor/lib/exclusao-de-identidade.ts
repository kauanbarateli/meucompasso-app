/**
 * O que a exclusão tira da identidade, na mesma transação que apaga a conta: sessões, códigos,
 * pares de acesso e o próprio acesso. Roda com o papel do serviço (ADR 0070).
 */
import type { Id } from "@app/base/identificadores";
import type { Instante } from "@app/base/tempo";
import { sql } from "kysely";
import type { Transacao } from "../modulo.ts";

/** O resumo de um código morto fica, no mínimo, o que um app pode passar sem contato. */
const DIAS_DO_AVISO_DE_EXCLUSAO = 30;

/**
 * Guarda o resumo dos códigos da conta, para o app ouvir que ela foi excluída e apagar a cópia.
 * Vem antes de apagar a conta: o gatilho dela derruba os aparelhos, e os códigos vão junto.
 * A linha do acesso fica travada: uma renovação em curso espera e depois falha na chave
 * estrangeira, sem deixar par que ninguém anotou. Deixa a transação sem papel assumido.
 */
export async function lembrarCodigosDaConta(banco: Transacao, titular: Id, agora: Instante) {
  await sql`SET LOCAL ROLE NONE`.execute(banco);
  await sql`SELECT 1 FROM identity."user" WHERE id = ${titular} FOR UPDATE`.execute(banco);
  const minimo = new Date(
    Date.parse(agora) + DIAS_DO_AVISO_DE_EXCLUSAO * 24 * 60 * 60 * 1000,
  ).toISOString();
  await sql`
    INSERT INTO identity.deleted_account_tokens (token_hash, expires_at)
    SELECT token, greatest("expiresAt", ${minimo}::timestamptz)
      FROM identity."oauthRefreshToken" WHERE "userId" = ${titular}
    UNION ALL
    SELECT token, greatest("expiresAt", ${minimo}::timestamptz)
      FROM identity."oauthAccessToken" WHERE "userId" = ${titular}
    ON CONFLICT (token_hash) DO NOTHING
  `.execute(banco);
}

export async function apagarAcesso(banco: Transacao, titular: Id, agora: Instante) {
  await lembrarCodigosDaConta(banco, titular, agora);
  // Códigos curtos levam o titular no valor, sem coluna própria.
  await sql`
    DELETE FROM identity.verification WHERE position(${titular} in value) > 0
  `.execute(banco);
  await sql`DELETE FROM identity.authorization_code_grant WHERE owner_id = ${titular}`.execute(
    banco,
  );
  // Sessões, senha, pares, aparelhos e consentimentos saem pela cascata do acesso.
  await sql`DELETE FROM identity."user" WHERE id = ${titular}`.execute(banco);
}

/** Verdadeiro: o código apresentado era de uma conta que foi excluída. */
export const eraDeContaExcluida = async (
  consultar: (consulta: string, parametros: unknown[]) => Promise<{ rows: readonly unknown[] }>,
  resumo: string,
  agora: Instante,
) =>
  (
    await consultar(
      "SELECT 1 FROM identity.deleted_account_tokens WHERE token_hash = $1 AND expires_at > $2",
      [resumo, agora],
    )
  ).rows.length > 0;
