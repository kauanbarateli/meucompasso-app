import { createHmac } from "node:crypto";
import type { Pool, PoolClient } from "pg";

export const resumoDoEndereco = (segredo: string, email: string) =>
  createHmac("sha256", segredo)
    .update("endereco")
    .update("\0")
    .update(email.toLowerCase())
    .digest("base64url");

/** Travas de endereço sempre precedem as linhas das identidades, em ordem estável. */
export async function travarEnderecos(
  cliente: PoolClient,
  segredo: string,
  emails: readonly (string | null)[],
) {
  const hashes = [
    ...new Set(
      emails
        .filter((email): email is string => Boolean(email))
        .map((email) => resumoDoEndereco(segredo, email)),
    ),
  ].sort();
  for (const hash of hashes)
    await cliente.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [hash]);
}

export async function enderecosDaConta(pool: Pool, titular: string) {
  const resultado = await pool.query<{ email: string; pendente: string | null }>(
    'SELECT u.email, p.address AS pendente FROM identity."user" u LEFT JOIN identity.pending_email_change p ON p.owner_id = u.id WHERE u.id = $1',
    [titular],
  );
  return resultado.rows[0] ?? null;
}
