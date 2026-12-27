import type { Instante } from "@app/base/tempo";
import { verifyPassword } from "better-auth/crypto";
import type { Pool } from "pg";
import { enderecosDaConta, travarEnderecos } from "./travas-de-email.ts";

export function trocaDeEmail(pool: Pool, segredo: string) {
  return async (
    titular: string,
    email: string,
    senha: string,
    agora: Instante,
  ): Promise<"ok" | "senha_incorreta" | "mudou"> => {
    const leitura = await pool.query<{ id: string; password: string }>(
      `SELECT id, password FROM identity.account WHERE "userId" = $1 AND "providerId" = 'credential' AND password IS NOT NULL`,
      [titular],
    );
    const credencial = leitura.rows[0];
    if (
      !credencial ||
      !(await verifyPassword({ hash: credencial.password, password: senha.normalize("NFKC") }))
    )
      return "senha_incorreta";
    const inicial = await enderecosDaConta(pool, titular);
    if (!inicial) return "mudou";
    const novo = email.trim().toLowerCase();
    const cliente = await pool.connect();
    try {
      await cliente.query("BEGIN");
      await cliente.query("SELECT public.conta_ativa_para_limpeza($1::uuid)", [titular]);
      await travarEnderecos(cliente, segredo, [inicial.email, inicial.pendente, novo]);
      const atual = await cliente.query(
        "SELECT 1 FROM identity.account WHERE id = $1 AND password = $2 FOR UPDATE",
        [credencial.id, credencial.password],
      );
      if (!atual.rowCount) {
        await cliente.query("ROLLBACK");
        return "mudou";
      }
      const usuario = await cliente.query<{ email: string }>(
        'SELECT email FROM identity."user" WHERE id = $1 FOR UPDATE',
        [titular],
      );
      const pendente = await cliente.query<{ address: string }>(
        "SELECT address FROM identity.pending_email_change WHERE owner_id = $1",
        [titular],
      );
      if (
        !usuario.rows[0] ||
        usuario.rows[0].email !== inicial.email ||
        (pendente.rows[0]?.address ?? null) !== inicial.pendente
      ) {
        await cliente.query("ROLLBACK");
        return "mudou";
      }
      await cliente.query("DELETE FROM identity.email_confirmation WHERE owner_id = $1", [titular]);
      await cliente.query("DELETE FROM identity.password_recovery WHERE owner_id = $1", [titular]);
      await cliente.query(
        "INSERT INTO identity.pending_email_change (owner_id, address, requested_at) VALUES ($1, $2, $3) ON CONFLICT (owner_id) DO UPDATE SET address = EXCLUDED.address, requested_at = EXCLUDED.requested_at",
        [titular, novo, agora],
      );
      await cliente.query("COMMIT");
      return "ok";
    } catch (erro) {
      await cliente.query("ROLLBACK");
      throw erro;
    } finally {
      cliente.release();
    }
  };
}
