import { createHmac } from "node:crypto";
import type { Pool } from "pg";

/** A contagem é separada do envio: uma recusa também fica gravada, sem prolongar o bloqueio. */
export async function permitirRecuperacao(
  conexoes: Pool,
  chave: string,
  email: string,
  limite: number,
): Promise<boolean> {
  if (!Number.isSafeInteger(limite) || limite < 1 || limite > 100) {
    throw new Error("Limite de recuperação inválido.");
  }
  const resumo = createHmac("sha256", chave)
    .update("recuperacao\0")
    .update(email.trim().toLowerCase())
    .digest("base64url");
  const { rows } = await conexoes.query<{ allowed: boolean }>(
    "SELECT identity.take_recovery_slot($1, $2) AS allowed",
    [resumo, limite],
  );
  return rows[0]?.allowed === true;
}

/** A chave só vive no processo durante o pedido e não entra em diagnóstico. */
export async function obterChaveDeRede(conexoes: Pool): Promise<{ dia: string; chave: Buffer }> {
  const { rows } = await conexoes.query<{ dia: string; chave: Buffer }>(
    "SELECT to_char(key_day, 'YYYY-MM-DD') AS dia, secret AS chave FROM identity.network_key_current()",
  );
  const linha = rows[0];
  if (linha?.chave.length !== 32) throw new Error("Chave diária indisponível.");
  return linha;
}
