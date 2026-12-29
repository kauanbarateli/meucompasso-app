import { createHash, randomBytes } from "node:crypto";
import type { Instante } from "@app/base/tempo";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import type { Pool, PoolClient } from "pg";
import { trocarChavesDaConta } from "./rascunhos-sessao.ts";
import { Recusa } from "./recusa.ts";
import { resumoDoEndereco } from "./travas-de-email.ts";

type ValidarSenha = (email: string) => string | null;
type Resultado =
  | { situacao: "trocada"; titular: string; email: string | null; cookie?: string }
  | { situacao: "link_invalido" | "senha_atual_incorreta" | "sem_sessao" | "limite" }
  | { situacao: "senha_recusada"; motivo: string };

const resumo = (token: string) => createHash("sha256").update(token).digest("base64url");
const credencial = "c.\"providerId\" = 'credential'";
const prazo = "expires_at > greatest($2::timestamptz, clock_timestamp())";

async function emTransacao<T>(pool: Pool, executar: (conexao: PoolClient) => Promise<T>) {
  const conexao = await pool.connect();
  try {
    await conexao.query("BEGIN");
    const retorno = await executar(conexao);
    await conexao.query("COMMIT");
    return retorno;
  } catch (erro) {
    await conexao.query("ROLLBACK");
    throw erro;
  } finally {
    conexao.release();
  }
}

async function exigirContaAtiva(conexao: PoolClient, titular: string) {
  const { rows } = await conexao.query<{ ativa: boolean }>(
    "SELECT public.conta_ativa_para_limpeza($1::uuid) AS ativa",
    [titular],
  );
  if (!rows[0]?.ativa) throw new Recusa("conta_suspensa");
}

export function senhasDeAcesso(pool: Pool, validadeDaSessao: number, segredo: string) {
  type Credencial = {
    id: string;
    titular: string;
    email: string;
    confirmado: boolean;
    password: string;
  };
  const campos =
    'c.id, c."userId" AS titular, u.email, u."emailVerified" AS confirmado, c.password';
  const credenciais = 'identity.account c JOIN identity."user" u ON c."userId" = u.id';

  async function atualizar(
    conexao: PoolClient,
    acesso: Credencial,
    derivado: string,
    agora: Instante,
  ) {
    await conexao.query(
      'UPDATE identity.account SET password = $2, "updatedAt" = $3 WHERE id = $1',
      [acesso.id, derivado, agora],
    );
    await conexao.query("DELETE FROM identity.password_recovery WHERE owner_id = $1", [
      acesso.titular,
    ]);
    // A senha encerra aparelhos pelo gatilho do ADR 0029. Revogar a concessão também
    // descarta os tokens e o aceite dos demais clientes (ADR 0019).
    await conexao.query(
      "UPDATE identity.authorized_client SET revoked_at = $2 WHERE owner_id = $1 AND revoked_at IS NULL",
      [acesso.titular, agora],
    );
    await conexao.query('DELETE FROM identity."session" WHERE "userId" = $1', [acesso.titular]);
    await trocarChavesDaConta(conexao, acesso.titular);
    const email = acesso.confirmado ? acesso.email : null;
    return { situacao: "trocada", titular: acesso.titular, email } as const;
  }

  return {
    async emitirRecuperacao(email: string, agora: Instante, duracaoSegundos: number) {
      const token = randomBytes(32).toString("base64url");
      const resultado = await pool.query(
        "INSERT INTO identity.password_recovery (token_hash, owner_id, expires_at, address_hash)" +
          ' SELECT $1, c."userId", $2::timestamptz + make_interval(secs => $3), $5' +
          ' FROM identity.account c WHERE c."userId" = identity.recovery_owner($4)' +
          " AND " +
          credencial +
          ' AND c.password IS NOT NULL AND public.conta_recuperavel(c."userId", $2::timestamptz)' +
          " FOR SHARE OF c",
        [
          resumo(token),
          agora,
          duracaoSegundos,
          email.trim().toLowerCase(),
          resumoDoEndereco(segredo, email.trim()),
        ],
      );
      return resultado.rowCount ? token : null;
    },

    async conferirRecuperacao(token: string, agora: Instante) {
      const resultado = await pool.query<{
        email: string;
        confirmado: boolean;
        address_hash: string | null;
      }>(
        `SELECT u.email, u."emailVerified" AS confirmado, r.address_hash FROM identity.password_recovery r JOIN identity."user" u ON u.id = r.owner_id WHERE r.token_hash = $1 AND NOT r.queued AND r.${prazo} AND public.conta_recuperavel(r.owner_id, $2::timestamptz)`,
        [resumo(token), agora],
      );
      const registro = resultado.rows[0];
      return Boolean(
        registro?.confirmado &&
          registro.address_hash &&
          registro.address_hash === resumoDoEndereco(segredo, registro.email),
      );
    },

    async redefinirSenha(
      dados: { token: string; senha: string; agora: Instante },
      validar: ValidarSenha,
    ): Promise<Resultado> {
      const hash = resumo(dados.token);
      const {
        rows: [pedido],
      } = await pool.query<{ owner_id: string; email: string; address_hash: string | null }>(
        "SELECT r.owner_id, u.email, r.address_hash FROM identity.password_recovery r" +
          ' JOIN identity."user" u ON u.id = r.owner_id' +
          " WHERE token_hash = $1 AND NOT r.queued AND " +
          prazo +
          ' AND u."emailVerified"',
        [hash, dados.agora],
      );
      if (!pedido?.address_hash || pedido.address_hash !== resumoDoEndereco(segredo, pedido.email))
        return { situacao: "link_invalido" };
      const motivo = validar(pedido.email);
      if (motivo) return { situacao: "senha_recusada", motivo };
      const derivado = await hashPassword(dados.senha.normalize("NFKC"));

      return emTransacao(pool, async (conexao) => {
        // Quem esqueceu a senha precisa entrar para desistir. Recuperar não desiste sozinho.
        const { rows: conta } = await conexao.query<{ pode: boolean }>(
          "SELECT public.conta_recuperavel($1::uuid, $2::timestamptz) AS pode",
          [pedido.owner_id, dados.agora],
        );
        if (!conta[0]?.pode) throw new Recusa("conta_suspensa");
        // Todos os caminhos travam a credencial antes de apagar links. A transação que chega
        // depois confere o prazo e se o link ainda existe com a trava já adquirida.
        const {
          rows: [acesso],
        } = await conexao.query<Credencial>(
          "SELECT " +
            campos +
            " FROM " +
            credenciais +
            ' WHERE c."userId" = $1 AND ' +
            credencial +
            " AND c.password IS NOT NULL FOR UPDATE OF c",
          [pedido.owner_id],
        );
        if (!acesso?.confirmado || acesso.email !== pedido.email)
          return { situacao: "link_invalido" };
        const usuario = await conexao.query<{ email: string; confirmado: boolean }>(
          'SELECT email, "emailVerified" AS confirmado FROM identity."user" WHERE id = $1 FOR UPDATE',
          [pedido.owner_id],
        );
        if (
          !usuario.rows[0]?.confirmado ||
          resumoDoEndereco(segredo, usuario.rows[0].email) !== pedido.address_hash
        )
          return { situacao: "link_invalido" };
        const consumo = await conexao.query(
          `DELETE FROM identity.password_recovery WHERE token_hash = $1 AND NOT queued AND ${prazo}`,
          [hash, dados.agora],
        );
        if (!consumo.rowCount) return { situacao: "link_invalido" };
        return atualizar(conexao, acesso, derivado, dados.agora);
      });
    },

    async trocarSenha(
      dados: {
        titular: string;
        sessao: string;
        senhaAtual: string;
        senha: string;
        agora: Instante;
      },
      validar: ValidarSenha,
      emitirCookie: (token: string) => Promise<string>,
    ): Promise<Resultado> {
      const {
        rows: [acesso],
      } = await pool.query<Credencial>(
        "SELECT " +
          campos +
          " FROM " +
          credenciais +
          ' WHERE c."userId" = $1 AND ' +
          credencial +
          " AND c.password IS NOT NULL",
        [dados.titular],
      );
      if (
        !acesso ||
        !(await verifyPassword({
          hash: acesso.password,
          password: dados.senhaAtual.normalize("NFKC"),
        }))
      )
        return { situacao: "senha_atual_incorreta" };
      const motivo = validar(acesso.email);
      if (motivo) return { situacao: "senha_recusada", motivo };
      const derivado = await hashPassword(dados.senha.normalize("NFKC"));

      const token = randomBytes(32).toString("base64url");
      const cookie = await emitirCookie(token);
      return emTransacao(pool, async (conexao) => {
        await exigirContaAtiva(conexao, acesso.titular);
        // Reconfere a senha depois de tomar a trava, pois outro pedido pode tê-la trocado
        // enquanto este calculava o derivado.
        const atual = await conexao.query(
          "SELECT 1 FROM identity.account WHERE id = $1 AND password = $2 FOR UPDATE",
          [acesso.id, acesso.password],
        );
        if (!atual.rowCount) return { situacao: "senha_atual_incorreta" };
        const sessao = await conexao.query(
          'SELECT 1 FROM identity."session" WHERE id = $1 AND "userId" = $2' +
            ' AND "expiresAt" > greatest($3::timestamptz, clock_timestamp()) FOR UPDATE',
          [dados.sessao, acesso.titular, dados.agora],
        );
        if (!sessao.rowCount) return { situacao: "sem_sessao" };
        const resultado = await atualizar(conexao, acesso, derivado, dados.agora);
        await conexao.query(
          'INSERT INTO identity."session" ("userId", token, "createdAt", "updatedAt", "expiresAt")' +
            " VALUES ($1, $2, $3, $3, $3::timestamptz + make_interval(secs => $4))",
          [acesso.titular, token, dados.agora, validadeDaSessao],
        );
        return { ...resultado, cookie };
      });
    },
  };
}
