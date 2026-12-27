/**
 * Os aparelhos: o registro na troca do código, o último uso, o encerramento e o apagamento da
 * resposta guardada quando o par novo é usado.
 */
import { createHash } from "node:crypto";
import type { Instante } from "@app/base/tempo";
import type { Pool } from "pg";

/** Sem contato por este tempo, o aparelho precisa entrar de novo. */
export const DIAS_SEM_CONTATO = 30;
/** A folga para repetir uma renovação cuja resposta se perdeu. */
export const JANELA_DE_REPETICAO_S = 60;

/** O que o aplicativo manda junto do código. */
export interface Apresentacao {
  instalacao: string;
  nome: string;
  versao: string;
}

export const CAMPOS_DO_APARELHO = ["installation_id", "device_name", "app_version"] as const;

/** Nulo: falta algo ou está fora do formato, e o código não é consumido. */
export function apresentacao(corpo: Readonly<Record<string, unknown>>): Apresentacao | null {
  const { installation_id: instalacao, device_name: nome, app_version: versao } = corpo;
  if (typeof instalacao !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(instalacao)) return null;
  if (typeof versao !== "string" || !/^[0-9A-Za-z.+-]{1,32}$/.test(versao)) return null;
  if (typeof nome !== "string" || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(nome)) return null;
  const aparado = nome.trim();
  const letras = [...aparado].length;
  return letras >= 1 && letras <= 100 ? { instalacao, nome: aparado, versao } : null;
}

const identificadorDoAparelho = (conta: string, instalacao: string) =>
  createHash("sha256").update(`aparelho/v1\n${conta}\n${instalacao}`).digest("base64url");

/**
 * Liga a concessão que acabou de ser trocada ao aparelho, criando-o ou trazendo-o de volta.
 * Nulo: a concessão ou o aparelho foram encerrados depois do aceite, e os tokens saem.
 */
export async function registrarAparelho(
  conexoes: Pool,
  dados: Apresentacao & { concessao: string; cliente: string; agora: Instante },
): Promise<{ conta: string; aparelho: string } | null> {
  const conexao = await conexoes.connect();
  try {
    await conexao.query("BEGIN");
    await conexao.query("SET LOCAL lock_timeout = '5s'");
    const { rows } = await conexao.query<{ owner_id: string }>(
      `SELECT owner_id FROM identity.authorization_code_grant
        WHERE code_hash = $1 AND client_id = $2 AND ended_at IS NULL FOR UPDATE`,
      [dados.concessao, dados.cliente],
    );
    const conta = rows[0]?.owner_id;
    const id = conta && identificadorDoAparelho(conta, dados.instalacao);
    // O nome é de quem o edita em Dispositivos: entrar de novo não o troca.
    const registro = id
      ? await conexao.query<{ generation: number }>(
          `INSERT INTO identity.device AS d
             (owner_id, client_id, id, name, app_version, last_contact_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (owner_id, client_id, id) DO UPDATE
             SET app_version = excluded.app_version,
                 last_contact_at = excluded.last_contact_at, ended_at = NULL
           WHERE d.ended_at IS NULL OR d.ended_at < (
             SELECT g.created_at FROM identity.authorization_code_grant g WHERE g.code_hash = $7)
           RETURNING generation`,
          [conta, dados.cliente, id, dados.nome, dados.versao, dados.agora, dados.concessao],
        )
      : null;
    const geracao = registro?.rows[0]?.generation;
    if (geracao === undefined || !conta || !id) {
      for (const tabela of ['identity."oauthAccessToken"', 'identity."oauthRefreshToken"']) {
        await conexao.query(`DELETE FROM ${tabela} WHERE "authorizationCodeId" = $1`, [
          dados.concessao,
        ]);
      }
      await conexao.query("COMMIT");
      return null;
    }
    await conexao.query(
      `UPDATE identity.authorization_code_grant SET device_id = $2, device_generation = $3
        WHERE code_hash = $1`,
      [dados.concessao, id, geracao],
    );
    await conexao.query("COMMIT");
    return { conta, aparelho: id };
  } catch (erro) {
    await conexao.query("ROLLBACK");
    throw erro;
  } finally {
    conexao.release();
  }
}

/** Grava o último uso, no máximo uma vez por hora. */
export async function marcarContato(
  conexoes: Pool,
  aparelho: { titular: string; cliente: string; id: string },
  agora: Instante,
): Promise<void> {
  await conexoes.query(
    `UPDATE identity.device SET last_contact_at = $4
      WHERE owner_id = $1 AND client_id = $2 AND id = $3
        AND last_contact_at <= $4::timestamptz - interval '1 hour'
        AND public.conta_ativa_para_limpeza(owner_id)`,
    [aparelho.titular, aparelho.cliente, aparelho.id, agora],
  );
}

/**
 * O par novo foi usado: a resposta guardada dos anteriores não tem mais para quê. A linha do
 * próprio par fica fora, porque outra chamada pode estar trocando-a agora.
 */
export async function apagarCopiasAnteriores(
  conexoes: Pool,
  concessao: string,
  parEmUso: string,
): Promise<void> {
  await conexoes.query(
    `UPDATE identity."oauthRefreshToken" SET "rotationReplayResponse" = NULL
      WHERE "authorizationCodeId" = $1 AND id <> $2 AND revoked IS NOT NULL
        AND "rotationReplayResponse" IS NOT NULL
        AND public.conta_ativa_para_limpeza("userId")`,
    [concessao, parEmUso],
  );
}

/** Falso: a conta não tem este aparelho ativo. */
export async function encerrarAparelho(
  conexoes: Pool,
  titular: string,
  cliente: string,
  id: string,
): Promise<boolean> {
  const { rowCount } = await conexoes.query(
    `UPDATE identity.device SET ended_at = now(), generation = generation + 1
      WHERE owner_id = $1 AND client_id = $2 AND id = $3 AND ended_at IS NULL`,
    [titular, cliente, id],
  );
  return rowCount === 1;
}

/**
 * Encerra o aparelho que apresentou este acesso, e só ele: é o que o aplicativo pede ao sair da
 * conta (ADR 0074). A geração do pedido é a entrada que emitiu o acesso: havendo entrada mais nova
 * no mesmo aparelho, o pedido é de antes dela, chegou atrasado e é ignorado.
 * Repetição com o mesmo acesso válido também é aceita. Falso: acesso inválido, vencido ou
 * anterior a uma entrada mais nova; nada muda.
 */
export async function encerrarAparelhoDoAcesso(
  conexoes: Pool,
  resumoDoAcesso: string,
  agora: Instante,
  clientes: readonly string[],
): Promise<boolean> {
  const valores = [resumoDoAcesso, agora, clientes];
  const encerrado = await conexoes.query(
    `UPDATE identity.device d SET ended_at = now(), generation = d.generation + 1
       FROM identity."oauthAccessToken" t
       JOIN identity.authorized_client a ON a.owner_id = t."userId" AND a.client_id = t."clientId"
       JOIN identity.authorization_code_grant g ON g.code_hash = t."authorizationCodeId"
        AND g.owner_id = a.owner_id AND g.client_id = a.client_id AND g.generation = a.generation
      WHERE t.token = $1 AND t."expiresAt" > $2 AND t.revoked IS NULL AND a.revoked_at IS NULL
        AND t."clientId" = ANY($3::text[])
        AND d.owner_id = g.owner_id AND d.client_id = g.client_id AND d.id = g.device_id
        AND d.generation = g.device_generation AND d.ended_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM identity.authorization_code_grant n
           WHERE n.owner_id = g.owner_id AND n.client_id = g.client_id AND n.device_id = g.device_id
             AND n.device_generation = d.generation AND n.created_at > g.created_at)
       RETURNING 1`,
    valores,
  );
  if (encerrado.rows.length) return true;
  // Outra repetição pode ter encerrado enquanto esta esperava a linha. Esta leitura é uma
  // consulta nova, depois da trava: na mesma consulta da escrita, ela ainda veria a ligação viva.
  const { rows } = await conexoes.query<{ aceito: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM identity."oauthAccessToken" t
       JOIN identity.authorized_client a ON a.owner_id = t."userId" AND a.client_id = t."clientId"
       JOIN identity.authorization_code_grant g ON g.code_hash = t."authorizationCodeId"
        AND g.owner_id = a.owner_id AND g.client_id = a.client_id AND g.generation = a.generation
       JOIN identity.device d ON d.owner_id = g.owner_id AND d.client_id = g.client_id AND d.id = g.device_id
       WHERE t.token = $1 AND t."expiresAt" > $2 AND t.revoked IS NULL AND a.revoked_at IS NULL
         AND t."clientId" = ANY($3::text[]) AND d.ended_at IS NOT NULL
         AND d.generation = g.device_generation + 1
         AND NOT EXISTS (
           SELECT 1 FROM identity.authorization_code_grant n
            WHERE n.owner_id = g.owner_id AND n.client_id = g.client_id AND n.device_id = g.device_id
              AND n.device_generation = g.device_generation AND n.created_at > g.created_at)
     ) AS aceito`,
    valores,
  );
  return rows[0]?.aceito === true;
}

/** Devolve quantos estavam ativos. Serve à troca de senha e à operação. */
export async function encerrarAparelhos(conexoes: Pool, titular: string): Promise<number> {
  const { rows } = await conexoes.query<{ total: number }>(
    "SELECT identity.end_devices($1) AS total",
    [titular],
  );
  return rows[0]?.total ?? 0;
}
