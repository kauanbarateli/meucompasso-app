import type { Instante } from "@app/base/tempo";
import { verifyPassword } from "better-auth/crypto";
import type { Pool } from "pg";

export function trocaDeEmail(pool: Pool) {
  return async (
    titular: string,
    email: string,
    senha: string,
    agora: Instante,
  ): Promise<boolean> => {
    const leitura = await pool.query<{ id: string; password: string }>(
      `SELECT id, password FROM identity.account WHERE "userId" = $1 AND "providerId" = 'credential' AND password IS NOT NULL`,
      [titular],
    );
    const credencial = leitura.rows[0];
    if (
      !credencial ||
      !(await verifyPassword({ hash: credencial.password, password: senha.normalize("NFKC") }))
    )
      return false;
    const cliente = await pool.connect();
    try {
      await cliente.query("BEGIN");
      const atual = await cliente.query(
        "SELECT 1 FROM identity.account WHERE id = $1 AND password = $2 FOR UPDATE",
        [credencial.id, credencial.password],
      );
      if (!atual.rowCount) {
        await cliente.query("ROLLBACK");
        return false;
      }
      await cliente.query('SELECT id FROM identity."user" WHERE id = $1 FOR UPDATE', [titular]);
      await cliente.query("DELETE FROM identity.email_confirmation WHERE owner_id = $1", [titular]);
      await cliente.query("DELETE FROM identity.password_recovery WHERE owner_id = $1", [titular]);
      await cliente.query(
        "INSERT INTO identity.pending_email_change (owner_id, address, requested_at) VALUES ($1, $2, $3) ON CONFLICT (owner_id) DO UPDATE SET address = EXCLUDED.address, requested_at = EXCLUDED.requested_at",
        [titular, email.trim().toLowerCase(), agora],
      );
      await cliente.query("COMMIT");
      return true;
    } catch (erro) {
      await cliente.query("ROLLBACK");
      throw erro;
    } finally {
      cliente.release();
    }
  };
}
