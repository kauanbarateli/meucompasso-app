import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Instante } from "@app/base/tempo";
import { hashPassword } from "better-auth/crypto";
import type { Pool, PoolClient } from "pg";
import { resumoDoEndereco, travarEnderecos } from "./travas-de-email.ts";

type Resultado =
  | { situacao: "criada"; titular: string; cookie: string }
  | { situacao: "link_invalido" }
  | { situacao: "senha_recusada"; motivo: string };

async function transacao<T>(pool: Pool, acao: (cliente: PoolClient) => Promise<T>) {
  const cliente = await pool.connect();
  try {
    await cliente.query("BEGIN");
    const resultado = await acao(cliente);
    await cliente.query("COMMIT");
    return resultado;
  } catch (erro) {
    await cliente.query("ROLLBACK");
    throw erro;
  } finally {
    cliente.release();
  }
}

export function disputaDeEndereco(pool: Pool, segredo: string, validadeDaSessao: number) {
  const resumo = (token: string) => createHash("sha256").update(token).digest("base64url");
  const endereco = (email: string) => resumoDoEndereco(segredo, email);
  return {
    async emitir(email: string, agora: Instante): Promise<string | null> {
      const normalizado = email.trim().toLowerCase();
      const token = randomBytes(32).toString("base64url");
      return transacao(pool, async (cliente) => {
        const hash = endereco(normalizado);
        await travarEnderecos(cliente, segredo, [normalizado]);
        const titular = await cliente.query<{ id: string }>(
          "SELECT identity.unconfirmed_recovery_owner($1) AS id",
          [normalizado],
        );
        const id = titular.rows[0]?.id;
        if (!id) return null;
        const usuario = await cliente.query<{ email: string; confirmado: boolean }>(
          'SELECT email, "emailVerified" AS confirmado FROM identity."user" WHERE id = $1 FOR UPDATE',
          [id],
        );
        if (!usuario.rows[0] || usuario.rows[0].confirmado || usuario.rows[0].email !== normalizado)
          return null;
        const limite = await cliente.query<{ total: string }>(
          "SELECT count(*) AS total FROM identity.email_delivery_rate WHERE address_hash = $1 AND kind = 'disputa' AND created_at > greatest($2::timestamptz, clock_timestamp()) - interval '1 hour'",
          [hash, agora],
        );
        if (Number(limite.rows[0]?.total ?? 0) >= 3) return null;
        const inserido = await cliente.query(
          "INSERT INTO identity.unconfirmed_recovery (token_hash, owner_id, address_hash, expires_at) SELECT $1, identity.unconfirmed_recovery_owner($2), $3, greatest($4::timestamptz, clock_timestamp()) + interval '1 hour' WHERE identity.unconfirmed_recovery_owner($2) IS NOT NULL",
          [resumo(token), normalizado, hash, agora],
        );
        if (!inserido.rowCount) return null;
        await cliente.query(
          "INSERT INTO identity.email_delivery_rate (address_hash, created_at, kind) VALUES ($1, greatest($2::timestamptz, clock_timestamp()), 'disputa')",
          [hash, agora],
        );
        return token;
      });
    },
    async comecarOutra(
      dados: { token: string; nome: string; senha: string; agora: Instante },
      validar: (email: string) => string | null,
      emitirCookie: (token: string) => Promise<string>,
    ): Promise<Resultado> {
      const hash = resumo(dados.token);
      const leitura = await pool.query<{ owner_id: string; email: string; address_hash: string }>(
        'SELECT r.owner_id, r.address_hash, u.email FROM identity.unconfirmed_recovery r JOIN identity."user" u ON u.id = r.owner_id WHERE r.token_hash = $1 AND r.expires_at > greatest($2::timestamptz, clock_timestamp())',
        [hash, dados.agora],
      );
      const pedido = leitura.rows[0];
      if (!pedido || pedido.address_hash !== endereco(pedido.email))
        return { situacao: "link_invalido" };
      const motivo = validar(pedido.email);
      if (motivo) return { situacao: "senha_recusada", motivo };
      const derivado = await hashPassword(dados.senha.normalize("NFKC"));
      const titular = randomUUID();
      const enderecoInterno = `${randomBytes(32).toString("hex")}@separada.invalid`;
      const tokenDaSessao = randomBytes(32).toString("base64url");
      const cookie = await emitirCookie(tokenDaSessao);
      try {
        return await transacao(pool, async (cliente): Promise<Resultado> => {
          await cliente.query("SELECT public.conta_ativa_para_limpeza($1::uuid)", [
            pedido.owner_id,
          ]);
          await travarEnderecos(cliente, segredo, [pedido.email]);
          const usuario = await cliente.query<{ email: string; confirmado: boolean }>(
            'SELECT email, "emailVerified" AS confirmado FROM identity."user" WHERE id = $1 FOR UPDATE',
            [pedido.owner_id],
          );
          const antigo = usuario.rows[0];
          if (!antigo || antigo.confirmado || antigo.email !== pedido.email)
            return { situacao: "link_invalido" };
          const usado = await cliente.query(
            "DELETE FROM identity.unconfirmed_recovery WHERE token_hash = $1 AND owner_id = $2 AND address_hash = $3 AND expires_at > greatest($4::timestamptz, clock_timestamp())",
            [hash, pedido.owner_id, pedido.address_hash, dados.agora],
          );
          if (!usado.rowCount) return { situacao: "link_invalido" };
          await cliente.query(
            'UPDATE identity."user" SET email = $3, "emailVerified" = false, "updatedAt" = $2 WHERE id = $1',
            [pedido.owner_id, dados.agora, enderecoInterno],
          );
          await cliente.query(
            "INSERT INTO identity.separated_access (user_id, separated_at, expires_at) VALUES ($1, greatest($2::timestamptz, clock_timestamp()), greatest($2::timestamptz, clock_timestamp()) + interval '30 days')",
            [pedido.owner_id, dados.agora],
          );
          await cliente.query("DELETE FROM identity.email_confirmation WHERE owner_id = $1", [
            pedido.owner_id,
          ]);
          await cliente.query("DELETE FROM identity.unconfirmed_recovery WHERE owner_id = $1", [
            pedido.owner_id,
          ]);
          await cliente.query("DELETE FROM identity.password_recovery WHERE owner_id = $1", [
            pedido.owner_id,
          ]);
          await cliente.query("DELETE FROM identity.pending_email_change WHERE owner_id = $1", [
            pedido.owner_id,
          ]);
          await cliente.query(
            'INSERT INTO identity."user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES ($1, $2, $3, true, $4, $4)',
            [titular, dados.nome, pedido.email, dados.agora],
          );
          await cliente.query(
            'INSERT INTO identity.account ("accountId", "providerId", "userId", password, "createdAt", "updatedAt") VALUES ($1::uuid::text, \'credential\', $1::uuid, $2, $3, $3)',
            [titular, derivado, dados.agora],
          );
          await cliente.query(
            'INSERT INTO identity."session" ("userId", token, "createdAt", "updatedAt", "expiresAt") VALUES ($1, $2, $3, $3, $3::timestamptz + make_interval(secs => $4))',
            [titular, tokenDaSessao, dados.agora, validadeDaSessao],
          );
          return { situacao: "criada", titular, cookie };
        });
      } catch (erro) {
        if ((erro as { code?: string }).code === "23505") return { situacao: "link_invalido" };
        throw erro;
      }
    },
  };
}
