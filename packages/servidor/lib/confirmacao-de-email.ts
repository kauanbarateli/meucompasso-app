import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type { Instante } from "@app/base/tempo";
import type { Pool, PoolClient } from "pg";
import { enderecosDaConta, travarEnderecos } from "./travas-de-email.ts";

type Link = { token: string; codigo: string; email: string; tipo: "confirmacao" | "troca" };
type Pendente = {
  token_hash: string;
  code_hash: string;
  address_hash: string;
  attempts: number;
  consumed_at: Date | null;
};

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

/** A identidade é obtida da sessão antes de chamar estas operações. */
export function confirmacaoDeEmail(pool: Pool, segredo: string) {
  const resumo = (tipo: string, texto: string) =>
    createHmac("sha256", segredo).update(tipo).update("\0").update(texto).digest("base64url");
  const igual = (a: string, b: string) => {
    const primeiro = Buffer.from(a);
    const segundo = Buffer.from(b);
    return primeiro.length === segundo.length && timingSafeEqual(primeiro, segundo);
  };
  return {
    /** Chamado pelo trabalho de entrega: nenhum segredo é guardado na fila. */
    async emitir(titular: string, agora: Instante): Promise<Link | null> {
      const inicial = await enderecosDaConta(pool, titular);
      if (!inicial) return null;
      return transacao(pool, async (cliente) => {
        await travarEnderecos(cliente, segredo, [inicial.email, inicial.pendente]);
        const usuario = await cliente.query<{ email: string; confirmado: boolean }>(
          'SELECT email, "emailVerified" AS confirmado FROM identity."user" WHERE id = $1 FOR UPDATE',
          [titular],
        );
        const pessoa = usuario.rows[0];
        if (!pessoa) return null;
        const pendente = await cliente.query<{ address: string }>(
          "SELECT address FROM identity.pending_email_change WHERE owner_id = $1",
          [titular],
        );
        if (
          pessoa.email !== inicial.email ||
          (pendente.rows[0]?.address ?? null) !== inicial.pendente
        )
          return null;
        const destino = pendente.rows[0]?.address ?? pessoa.email;
        if ((!pendente.rows[0] && pessoa.confirmado) || destino.endsWith("@separada.invalid"))
          return null;
        const endereco = resumo("endereco", destino.toLowerCase());
        const tipo = pendente.rows[0] ? "troca" : "confirmacao";
        const limite = await cliente.query<{ quantidade: string }>(
          "SELECT count(*) AS quantidade FROM identity.email_delivery_rate WHERE address_hash = $1 AND kind = $3 AND created_at > greatest($2::timestamptz, clock_timestamp()) - interval '1 hour'",
          [endereco, agora, tipo],
        );
        if (Number(limite.rows[0]?.quantidade ?? 0) >= 3) return null;
        await cliente.query(
          "INSERT INTO identity.email_delivery_rate (address_hash, created_at, kind) VALUES ($1, greatest($2::timestamptz, clock_timestamp()), $3)",
          [endereco, agora, tipo],
        );
        const token = randomBytes(32).toString("base64url");
        const codigo = String(randomInt(0, 1_000_000)).padStart(6, "0");
        await cliente.query(
          "INSERT INTO identity.email_confirmation (owner_id, token_hash, code_hash, address_hash, created_at, expires_at) VALUES ($1, $2, $3, $4, greatest($5::timestamptz, clock_timestamp()), greatest($5::timestamptz, clock_timestamp()) + interval '1 hour')",
          [
            titular,
            resumo("token", token),
            resumo("codigo", `${titular}:${codigo}`),
            endereco,
            agora,
          ],
        );
        return { token, codigo, email: destino, tipo };
      });
    },
    async confirmar(
      titular: string,
      prova: { token: string } | { codigo: string },
      agora: Instante,
      aoTrocar?: (antigo: string) => void | Promise<void>,
    ): Promise<boolean> {
      const inicial = await enderecosDaConta(pool, titular);
      if (!inicial) return false;
      const aviso: { anterior: string | null } = { anterior: null };
      let confirmado: boolean;
      try {
        confirmado = await transacao(pool, async (cliente) => {
          await cliente.query("SELECT public.conta_ativa_para_limpeza($1::uuid)", [titular]);
          await travarEnderecos(cliente, segredo, [inicial.email, inicial.pendente]);
          // A recuperação prende a credencial antes de emitir ou consumir um link.
          await cliente.query(
            'SELECT id FROM identity.account WHERE "userId" = $1 ORDER BY id FOR UPDATE',
            [titular],
          );
          const usuario = await cliente.query<{ email: string; confirmado: boolean }>(
            'SELECT email, "emailVerified" AS confirmado FROM identity."user" WHERE id = $1 FOR UPDATE',
            [titular],
          );
          const pessoa = usuario.rows[0];
          if (!pessoa) return false;
          const pendente = await cliente.query<{ address: string }>(
            "SELECT address FROM identity.pending_email_change WHERE owner_id = $1",
            [titular],
          );
          if (
            pessoa.email !== inicial.email ||
            (pendente.rows[0]?.address ?? null) !== inicial.pendente
          ) {
            if (!("token" in prova) || !pessoa.confirmado || pendente.rows[0]) return false;
            const anterior = await cliente.query<{ address_hash: string }>(
              "SELECT address_hash FROM identity.email_confirmation WHERE owner_id = $1 AND token_hash = $2 AND consumed_at IS NOT NULL AND expires_at > greatest($3::timestamptz, clock_timestamp())",
              [titular, resumo("token", prova.token), agora],
            );
            return Boolean(
              anterior.rows[0] &&
                igual(
                  anterior.rows[0].address_hash,
                  resumo("endereco", pessoa.email.toLowerCase()),
                ),
            );
          }
          const destino = pendente.rows[0]?.address ?? pessoa.email;
          const porToken = "token" in prova;
          const links = await cliente.query<Pendente>(
            "SELECT token_hash, code_hash, address_hash, attempts, consumed_at FROM identity.email_confirmation WHERE owner_id = $1 AND expires_at > greatest($2::timestamptz, clock_timestamp()) AND " +
              (porToken ? "token_hash = $3" : "consumed_at IS NULL") +
              " ORDER BY created_at DESC LIMIT 1 FOR UPDATE",
            porToken ? [titular, agora, resumo("token", prova.token)] : [titular, agora],
          );
          const link = links.rows[0];
          if (!link || !igual(link.address_hash, resumo("endereco", destino.toLowerCase())))
            return false;
          if (link.consumed_at) return porToken && pessoa.confirmado;
          if (!porToken) {
            if (link.attempts >= 5) return false;
            if (!igual(link.code_hash, resumo("codigo", `${titular}:${prova.codigo}`))) {
              await cliente.query(
                "UPDATE identity.email_confirmation SET attempts = attempts + 1 WHERE token_hash = $1",
                [link.token_hash],
              );
              return false;
            }
          }
          if (pendente.rows[0] && pessoa.confirmado && !pessoa.email.endsWith("@separada.invalid"))
            aviso.anterior = pessoa.email;
          await cliente.query(
            'UPDATE identity."user" SET email = $3, "emailVerified" = true, "updatedAt" = $2 WHERE id = $1',
            [titular, agora, destino],
          );
          if (pendente.rows[0]) {
            await cliente.query("DELETE FROM identity.password_recovery WHERE owner_id = $1", [
              titular,
            ]);
            await cliente.query("DELETE FROM identity.pending_email_change WHERE owner_id = $1", [
              titular,
            ]);
            await cliente.query("DELETE FROM identity.separated_access WHERE user_id = $1", [
              titular,
            ]);
          }
          await cliente.query(
            "UPDATE identity.email_confirmation SET consumed_at = $2 WHERE token_hash = $1",
            [link.token_hash, agora],
          );
          return true;
        });
      } catch (erro) {
        if ((erro as { code?: string }).code === "23505") return false;
        throw erro;
      }
      if (confirmado && aviso.anterior && aoTrocar) {
        try {
          await aoTrocar(aviso.anterior);
        } catch {
          /* A entrega não desfaz a confirmação. */
        }
      }
      return confirmado;
    },
  };
}
