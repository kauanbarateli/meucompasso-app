/** Chave e escolha são separadas por conta e navegador, nunca pelo endereço da pessoa. */
import { randomBytes } from "node:crypto";
import { sql } from "kysely";
import { contaComAceite, type FontesDaApi, Recusa } from "./api.ts";
import { temCookieDeSessao } from "./identidade.ts";
import type { Diagnostico } from "./lib/diagnostico.ts";
import {
  cookieDoNavegador,
  navegadorDoCookie,
  novoNavegador,
  resumoAntigoDoNavegador,
  resumoDoNavegador,
} from "./lib/navegador-rascunho.ts";
import { codigoPorVersao } from "./lib/versao.ts";

/** Na entrada, dá ao navegador um número que não depende de conta. */
export function cookieDeRascunhoNaEntrada(pedido: Request): string | null {
  return navegadorDoCookie(pedido.headers.get("cookie"))
    ? null
    : cookieDoNavegador(novoNavegador());
}

async function escolha(pedido: Request): Promise<{ autorizar: boolean; desativar: boolean }> {
  const partes: Uint8Array[] = [];
  let tamanho = 0;
  for await (const parte of pedido.body ?? []) {
    tamanho += parte.byteLength;
    if (tamanho > 1024) throw new Recusa("invalido");
    partes.push(parte);
  }
  if (!tamanho) return { autorizar: false, desativar: false };
  try {
    const valor: unknown = JSON.parse(Buffer.concat(partes).toString("utf8"));
    if (!valor || typeof valor !== "object" || Array.isArray(valor)) throw new Error();
    const dados = valor as Record<string, unknown>;
    if (Object.keys(dados).some((campo) => campo !== "autorizar" && campo !== "desativar"))
      throw new Error();
    if (
      (dados.autorizar !== undefined && typeof dados.autorizar !== "boolean") ||
      (dados.desativar !== undefined && typeof dados.desativar !== "boolean") ||
      (dados.autorizar === true && dados.desativar === true)
    )
      throw new Error();
    return { autorizar: dados.autorizar === true, desativar: dados.desativar === true };
  } catch {
    throw new Recusa("invalido");
  }
}

export function criarApiDeRascunhos(fontes: FontesDaApi) {
  return {
    async tratar(pedido: Request): Promise<Response> {
      const inicio = performance.now();
      const diagnostico: Diagnostico = {
        evento: "consulta",
        nome: "chaveDeRascunho",
        canal: null,
        codigo: "ok",
        duracao_ms: 0,
        request_id: fontes.ids.novo(),
      };
      let status = 200;
      let corpo: object;
      const cabecalhos = new Headers({ "cache-control": "no-store" });
      try {
        const antigo = fontes.versoesMinimas && codigoPorVersao(pedido, fontes.versoesMinimas);
        if (antigo) throw new Recusa(antigo);
        if (pedido.method !== "POST" || new URL(pedido.url).pathname !== "/api/v1/rascunhos/chave")
          throw new Recusa("nao_encontrado");
        if (!temCookieDeSessao(pedido.headers.get("cookie"))) throw new Recusa("sem_sessao");
        if (pedido.headers.has("authorization")) throw new Recusa("sem_permissao");
        const sessao = await fontes.sessoes.sessaoDe(pedido, fontes.relogio.agora());
        if (!sessao) throw new Recusa("sem_sessao");
        diagnostico.canal = sessao.canal;
        if (sessao.canal !== "web" || !sessao.doAplicativo) throw new Recusa("sem_permissao");
        if (!sessao.idDaSessao) throw new Recusa("sem_sessao");
        const conta = pedido.headers.get("x-app-account");
        if (!conta) throw new Recusa("invalido");
        if (conta !== sessao.titular) throw new Recusa("sem_sessao");
        if (pedido.headers.get("origin") !== fontes.origem) throw new Recusa("sem_permissao");
        await fontes.banco.lerComoPessoa(sessao.titular, (banco) =>
          contaComAceite(fontes, banco, sessao.titular),
        );
        const decisao = await escolha(pedido);
        const navegador = navegadorDoCookie(pedido.headers.get("cookie")) ?? novoNavegador();
        const resumo = resumoDoNavegador(navegador, sessao.titular);
        const antigoResumo = resumoAntigoDoNavegador(navegador);
        const agora = fontes.relogio.agora();
        const linha = await fontes.banco.comoPessoa(sessao.titular, async (banco) => {
          // A sessão é travada antes da chave: sair e trocar senha usam a mesma ordem.
          await sql`RESET ROLE`.execute(banco);
          const viva = await sql`SELECT 1 FROM identity."session" WHERE id = ${sessao.idDaSessao}
            AND "userId" = ${sessao.titular} AND "expiresAt" > greatest(${agora}::timestamptz, clock_timestamp()) FOR UPDATE`.execute(
            banco,
          );
          if (!viva.rows.length) throw new Recusa("sem_sessao");
          await sql`SET LOCAL ROLE app_person`.execute(banco);
          await contaComAceite(fontes, banco, sessao.titular);
          // Atualize a identificação sem trocar a chave dos rascunhos que já existem.
          await sql`UPDATE draft_keys SET browser_hash = ${resumo}
            WHERE owner_id = ${sessao.titular} AND browser_hash = ${antigoResumo}
              AND NOT EXISTS (SELECT 1 FROM draft_keys WHERE owner_id = ${sessao.titular} AND browser_hash = ${resumo})`.execute(
            banco,
          );
          if (decisao.autorizar) {
            await sql`INSERT INTO draft_keys (owner_id, browser_hash, key_bytes, trusted, expires_at)
              VALUES (${sessao.titular}, ${resumo}, ${randomBytes(32)}, true, ${agora}::timestamptz + interval '30 days')
              ON CONFLICT (owner_id, browser_hash) DO UPDATE SET
                key_bytes = CASE WHEN NOT draft_keys.trusted OR draft_keys.expires_at <= ${agora}::timestamptz
                  THEN EXCLUDED.key_bytes ELSE draft_keys.key_bytes END,
                expires_at = CASE WHEN NOT draft_keys.trusted OR draft_keys.expires_at <= ${agora}::timestamptz
                  THEN EXCLUDED.expires_at ELSE draft_keys.expires_at END,
                trusted = true`.execute(banco);
          } else if (decisao.desativar) {
            await sql`UPDATE draft_keys SET trusted = false, key_bytes = ${randomBytes(32)}, version = version + 1
              WHERE owner_id = ${sessao.titular} AND browser_hash = ${resumo}`.execute(banco);
          }
          return (
            await sql<{ key_bytes: Buffer }>`UPDATE draft_keys
            SET expires_at = greatest(expires_at, ${agora}::timestamptz + interval '30 days')
            WHERE owner_id = ${sessao.titular} AND browser_hash = ${resumo} AND trusted
              AND expires_at > ${agora}::timestamptz RETURNING key_bytes`.execute(banco)
          ).rows[0];
        });
        cabecalhos.append("set-cookie", cookieDoNavegador(navegador));
        if (linha && linha.key_bytes.length !== 32) throw new Recusa("indisponivel");
        corpo = {
          data: linha
            ? { autorizado: true, chave: linha.key_bytes.toString("base64") }
            : { autorizado: false },
        };
      } catch (erro) {
        const recusa = erro instanceof Recusa ? erro : new Recusa("indisponivel");
        status = recusa.status;
        diagnostico.codigo = recusa.codigo;
        corpo = { error: { code: recusa.codigo, message: recusa.message } };
      }
      diagnostico.contagem = status === 200 ? 1 : 0;
      diagnostico.duracao_ms = Math.max(0, Math.round(performance.now() - inicio));
      fontes.registrar(diagnostico);
      return Response.json(corpo, { status, headers: cabecalhos });
    },
  };
}
